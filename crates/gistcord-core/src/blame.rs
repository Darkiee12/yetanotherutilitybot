use imara_diff::{Algorithm, Diff, InternedInput};

use crate::codec::{ByteReader, CommitHeader, PayloadKind};
use crate::constants::{OP_COPY_FROM_CHILD, OP_INSERT_PARENT_LINES};
use crate::delta::ReverseDelta;
use crate::domain::{CommitHash, DiscordId, Version};
use crate::error::CoreError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlameLine<'a> {
    pub line_number: u16,
    pub hash: CommitHash,
    pub author_name: &'a str,
    pub author_id: DiscordId,
    pub version: Version,
    pub text: &'a str,
}

#[derive(Debug)]
pub struct BlameEngine;

impl BlameEngine {
    /// Computes per-line blame attribution for the HEAD commit.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError`] if the history is empty, HEAD is not a keyframe,
    /// or any reverse delta payload is malformed.
    pub fn compute<'a>(commits: &[CommitHeader<'a>]) -> Result<Vec<BlameLine<'a>>, CoreError> {
        let head = commits.first().ok_or(CoreError::EmptyHistory)?;
        if head.payload_kind != PayloadKind::Keyframe {
            return Err(CoreError::CorruptDelta(
                "HEAD commit is not a keyframe".to_owned(),
            ));
        }
        let head_content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
        let head_lines: Vec<&'a str> = ReverseDelta::split_lines(head_content)
            .into_iter()
            .map(|line| line.trim_end_matches('\n'))
            .collect();

        if head_lines.is_empty() {
            return Ok(Vec::new());
        }

        let line_count = head_lines.len();
        let mut owner: Vec<Option<u16>> = vec![None; line_count];
        let mut tracked: Vec<Option<u16>> =
            (0..line_count).map(|i| u16::try_from(i).ok()).collect();
        let mut parent_tracked: Vec<Option<u16>> = Vec::with_capacity(line_count);
        let mut copied: Vec<bool> = Vec::with_capacity(line_count);
        let mut unassigned = line_count;
        let mut cached_text: Option<(usize, String)> = None;

        for idx in 0..commits.len().saturating_sub(1) {
            if unassigned == 0 {
                break;
            }
            let commit_idx_u16 = u16::try_from(idx).map_err(|_| CoreError::LengthOverflow)?;
            let parent = commits
                .get(idx + 1)
                .ok_or_else(|| CoreError::CorruptDelta("missing parent commit".to_owned()))?;

            copied.clear();
            copied.resize(tracked.len(), false);
            parent_tracked.clear();

            match parent.payload_kind {
                PayloadKind::ReverseDelta => {
                    Self::step_reverse_delta(
                        parent.payload_bytes,
                        &tracked,
                        &mut copied,
                        &mut parent_tracked,
                    )?;
                }
                PayloadKind::Keyframe => {
                    let child_text = Self::ensure_text_at(commits, idx, &mut cached_text)?;
                    let parent_text = ReverseDelta::decode_keyframe(parent.payload_bytes)?;
                    Self::step_keyframe(
                        &child_text,
                        parent_text,
                        &tracked,
                        &mut copied,
                        &mut parent_tracked,
                    );
                    cached_text = Some((idx + 1, parent_text.to_owned()));
                }
            }

            Self::assign_unassigned(
                &copied,
                &tracked,
                commit_idx_u16,
                &mut owner,
                &mut unassigned,
            );
            std::mem::swap(&mut tracked, &mut parent_tracked);
        }

        let last_idx = u16::try_from(commits.len().saturating_sub(1))
            .map_err(|_| CoreError::LengthOverflow)?;
        let mut result = Vec::with_capacity(line_count);
        for (line_idx, text) in head_lines.into_iter().enumerate() {
            let commit_idx =
                usize::from(owner.get(line_idx).copied().flatten().unwrap_or(last_idx));
            let commit = commits.get(commit_idx).ok_or_else(|| {
                CoreError::CorruptDelta("blame commit index out of bounds".to_owned())
            })?;
            let line_number = u16::try_from(line_idx + 1).map_err(|_| CoreError::LengthOverflow)?;
            result.push(BlameLine {
                line_number,
                hash: commit.hash,
                author_name: commit.author_name,
                author_id: commit.author_id,
                version: commit.version,
                text,
            });
        }
        Ok(result)
    }

    fn step_reverse_delta(
        payload_bytes: &[u8],
        tracked: &[Option<u16>],
        copied: &mut [bool],
        parent_tracked: &mut Vec<Option<u16>>,
    ) -> Result<(), CoreError> {
        let mut reader = ByteReader::new(payload_bytes);
        while reader.remaining() > 0 {
            let op = reader.read_u8()?;
            match op {
                OP_COPY_FROM_CHILD => {
                    let start = usize::from(reader.read_u16()?);
                    let count = usize::from(reader.read_u16()?);
                    let end = start
                        .checked_add(count)
                        .ok_or_else(|| CoreError::CorruptDelta("blame copy overflow".to_owned()))?;
                    let copied_slice = copied.get_mut(start..end).ok_or_else(|| {
                        CoreError::CorruptDelta("blame copy range exceeds tracked lines".to_owned())
                    })?;
                    let tracked_slice = tracked.get(start..end).ok_or_else(|| {
                        CoreError::CorruptDelta("blame copy range exceeds tracked lines".to_owned())
                    })?;
                    for (flag, &slot) in copied_slice.iter_mut().zip(tracked_slice.iter()) {
                        *flag = true;
                        parent_tracked.push(slot);
                    }
                }
                OP_INSERT_PARENT_LINES => {
                    let count = usize::from(reader.read_u16()?);
                    for _ in 0..count {
                        let _ = reader.read_str()?;
                        parent_tracked.push(None);
                    }
                }
                other => return Err(CoreError::InvalidDeltaOpcode(other)),
            }
        }
        Ok(())
    }

    fn step_keyframe(
        child_text: &str,
        parent_text: &str,
        tracked: &[Option<u16>],
        copied: &mut [bool],
        parent_tracked: &mut Vec<Option<u16>>,
    ) {
        let input = InternedInput::new(child_text, parent_text);
        let mut diff = Diff::compute(Algorithm::Histogram, &input);
        diff.postprocess_lines(&input);

        let mut child_cursor: usize = 0;
        for hunk in diff.hunks() {
            let before_start = hunk.before.start as usize;
            let before_end = hunk.before.end as usize;
            for (flag, &slot) in copied
                .iter_mut()
                .zip(tracked.iter())
                .take(before_start)
                .skip(child_cursor)
            {
                *flag = true;
                parent_tracked.push(slot);
            }
            for _ in hunk.after {
                parent_tracked.push(None);
            }
            child_cursor = before_end;
        }
        for (flag, &slot) in copied.iter_mut().zip(tracked.iter()).skip(child_cursor) {
            *flag = true;
            parent_tracked.push(slot);
        }
    }

    fn assign_unassigned(
        copied: &[bool],
        tracked: &[Option<u16>],
        commit_idx_u16: u16,
        owner: &mut [Option<u16>],
        unassigned: &mut usize,
    ) {
        for (&was_copied, &slot) in copied.iter().zip(tracked.iter()) {
            if !was_copied
                && let Some(head_line) = slot
                && let Some(owner_slot) = owner.get_mut(usize::from(head_line))
                && owner_slot.is_none()
            {
                *owner_slot = Some(commit_idx_u16);
                *unassigned = unassigned.saturating_sub(1);
            }
        }
    }

    fn ensure_text_at(
        commits: &[CommitHeader<'_>],
        target_idx: usize,
        cached: &mut Option<(usize, String)>,
    ) -> Result<String, CoreError> {
        if let Some((idx, text)) = cached
            && *idx == target_idx
        {
            return Ok(text.clone());
        }
        let mut kf = target_idx;
        while kf > 0
            && commits
                .get(kf)
                .is_some_and(|c| c.payload_kind != PayloadKind::Keyframe)
        {
            kf -= 1;
        }
        let keyframe_commit = commits
            .get(kf)
            .ok_or_else(|| CoreError::CorruptDelta("missing keyframe for blame".to_owned()))?;
        if keyframe_commit.payload_kind != PayloadKind::Keyframe {
            return Err(CoreError::CorruptDelta(
                "missing keyframe for blame".to_owned(),
            ));
        }
        let mut current = ReverseDelta::decode_keyframe(keyframe_commit.payload_bytes)?.to_owned();
        let mut scratch = String::with_capacity(current.len());
        let replay_slice = commits.get((kf + 1)..=target_idx).unwrap_or(&[]);
        for commit in replay_slice {
            match commit.payload_kind {
                PayloadKind::Keyframe => {
                    current.clear();
                    current.push_str(ReverseDelta::decode_keyframe(commit.payload_bytes)?);
                }
                PayloadKind::ReverseDelta => {
                    ReverseDelta::apply_into(&current, commit.payload_bytes, &mut scratch)?;
                    std::mem::swap(&mut current, &mut scratch);
                }
            }
        }
        *cached = Some((target_idx, current.clone()));
        Ok(current)
    }
}
