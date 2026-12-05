use imara_diff::{Algorithm, BasicLineDiffPrinter, Diff, InternedInput, UnifiedDiffConfig};

use crate::codec::{ByteReader, ByteWriter, CommitHeader, CommitRecord, HistoryFile, PayloadKind};
use crate::constants::{
    COMMIT_HASH_HEX_LEN, DIFF_CONTEXT_LINES, OP_COPY_FROM_CHILD, OP_INSERT_PARENT_LINES,
};
use crate::domain::{CommitHash, CommitMessage, DiscordId, GistContent, Version};
use crate::error::CoreError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeltaOp<'a> {
    CopyFromChild { start_line: u16, count: u16 },
    InsertParentLines(Vec<&'a str>),
}

#[derive(Debug)]
pub struct ReverseDelta;

impl ReverseDelta {
    #[must_use]
    pub fn split_lines(content: &str) -> Vec<&str> {
        if content.is_empty() {
            return Vec::new();
        }
        content.split_inclusive('\n').collect()
    }

    #[must_use]
    pub fn compute_line_churn(parent: &str, child: &str) -> (u16, u16) {
        let input = InternedInput::new(parent, child);
        let mut diff = Diff::compute(Algorithm::Histogram, &input);
        diff.postprocess_lines(&input);
        let added = u16::try_from(diff.count_additions()).unwrap_or(u16::MAX);
        let removed = u16::try_from(diff.count_removals()).unwrap_or(u16::MAX);
        (added, removed)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn encode(child: &str, parent: &str) -> Result<Vec<u8>, CoreError> {
        let input = InternedInput::new(child, parent);
        let mut diff = Diff::compute(Algorithm::Histogram, &input);
        diff.postprocess_lines(&input);

        let mut writer = ByteWriter::with_capacity(parent.len().min(512) + 32);
        let mut child_cursor: u32 = 0;

        for hunk in diff.hunks() {
            if hunk.before.start > child_cursor {
                let start = u16::try_from(child_cursor).map_err(|_| CoreError::LengthOverflow)?;
                let count = u16::try_from(hunk.before.start - child_cursor)
                    .map_err(|_| CoreError::LengthOverflow)?;
                writer.write_u8(OP_COPY_FROM_CHILD);
                writer.write_u16(start);
                writer.write_u16(count);
            }
            if !hunk.after.is_empty() {
                let line_count =
                    u16::try_from(hunk.after.len()).map_err(|_| CoreError::LengthOverflow)?;
                writer.write_u8(OP_INSERT_PARENT_LINES);
                writer.write_u16(line_count);
                for idx in hunk.after {
                    let token = *input.after.get(idx as usize).ok_or_else(|| {
                        CoreError::CorruptDelta("token index out of bounds".to_owned())
                    })?;
                    writer.write_str(input.interner[token])?;
                }
            }
            child_cursor = hunk.before.end;
        }

        let child_len = u32::try_from(input.before.len()).map_err(|_| CoreError::LengthOverflow)?;
        if child_len > child_cursor {
            let start = u16::try_from(child_cursor).map_err(|_| CoreError::LengthOverflow)?;
            let count =
                u16::try_from(child_len - child_cursor).map_err(|_| CoreError::LengthOverflow)?;
            writer.write_u8(OP_COPY_FROM_CHILD);
            writer.write_u16(start);
            writer.write_u16(count);
        }

        Ok(writer.into_vec())
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn parse(bytes: &[u8]) -> Result<Vec<DeltaOp<'_>>, CoreError> {
        let mut reader = ByteReader::new(bytes);
        let mut ops = Vec::with_capacity(16);
        while reader.remaining() > 0 {
            let op = reader.read_u8()?;
            match op {
                OP_COPY_FROM_CHILD => {
                    let start_line = reader.read_u16()?;
                    let count = reader.read_u16()?;
                    ops.push(DeltaOp::CopyFromChild { start_line, count });
                }
                OP_INSERT_PARENT_LINES => {
                    let line_count = usize::from(reader.read_u16()?);
                    let mut lines = Vec::with_capacity(line_count);
                    for _ in 0..line_count {
                        lines.push(reader.read_str()?);
                    }
                    ops.push(DeltaOp::InsertParentLines(lines));
                }
                other => return Err(CoreError::InvalidDeltaOpcode(other)),
            }
        }
        Ok(ops)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn apply_into(child: &str, delta_bytes: &[u8], out: &mut String) -> Result<(), CoreError> {
        let child_lines = Self::split_lines(child);
        let mut reader = ByteReader::new(delta_bytes);
        out.clear();
        while reader.remaining() > 0 {
            let op = reader.read_u8()?;
            match op {
                OP_COPY_FROM_CHILD => {
                    let start = usize::from(reader.read_u16()?);
                    let count = usize::from(reader.read_u16()?);
                    let end = start
                        .checked_add(count)
                        .ok_or_else(|| CoreError::CorruptDelta("copy range overflow".to_owned()))?;
                    let slice = child_lines.get(start..end).ok_or_else(|| {
                        CoreError::CorruptDelta("copy range exceeds child line count".to_owned())
                    })?;
                    for line in slice {
                        out.push_str(line);
                    }
                }
                OP_INSERT_PARENT_LINES => {
                    let line_count = usize::from(reader.read_u16()?);
                    for _ in 0..line_count {
                        out.push_str(reader.read_str()?);
                    }
                }
                other => return Err(CoreError::InvalidDeltaOpcode(other)),
            }
        }
        Ok(())
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn apply(child: &str, delta_bytes: &[u8]) -> Result<String, CoreError> {
        let mut out = String::with_capacity(child.len());
        Self::apply_into(child, delta_bytes, &mut out)?;
        Ok(out)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn decode_keyframe(payload_bytes: &[u8]) -> Result<&str, CoreError> {
        std::str::from_utf8(payload_bytes).map_err(|_| CoreError::InvalidUtf8)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if the target version is missing or delta replay fails.
    pub fn reconstruct_version(
        commits: &[CommitHeader<'_>],
        target_version: Version,
    ) -> Result<String, CoreError> {
        let target_idx = commits
            .iter()
            .position(|c| c.version == target_version)
            .ok_or_else(|| CoreError::VersionNotFound(target_version.get()))?;

        let mut keyframe_idx = target_idx;
        while keyframe_idx > 0
            && commits
                .get(keyframe_idx)
                .is_some_and(|c| c.payload_kind != PayloadKind::Keyframe)
        {
            keyframe_idx -= 1;
        }

        let keyframe_commit = commits.get(keyframe_idx).ok_or_else(|| {
            CoreError::CorruptDelta("no keyframe ancestor found for target version".to_owned())
        })?;
        if keyframe_commit.payload_kind != PayloadKind::Keyframe {
            return Err(CoreError::CorruptDelta(
                "no keyframe ancestor found for target version".to_owned(),
            ));
        }

        let mut current = Self::decode_keyframe(keyframe_commit.payload_bytes)?.to_owned();
        let mut scratch = String::with_capacity(current.len());
        let replay_slice = commits.get((keyframe_idx + 1)..=target_idx).unwrap_or(&[]);
        for commit in replay_slice {
            match commit.payload_kind {
                PayloadKind::Keyframe => {
                    current.clear();
                    current.push_str(Self::decode_keyframe(commit.payload_bytes)?);
                }
                PayloadKind::ReverseDelta => {
                    Self::apply_into(&current, commit.payload_bytes, &mut scratch)?;
                    std::mem::swap(&mut current, &mut scratch);
                }
            }
        }
        Ok(current)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn push_head(
        history: &mut HistoryFile,
        author_id: DiscordId,
        author_name: String,
        timestamp: i64,
        message: CommitMessage,
        content: GistContent,
    ) -> Result<(), CoreError> {
        let prev_head = history.commits.first().ok_or(CoreError::EmptyHistory)?;
        let prev_version = prev_head.version;
        let prev_content = Self::decode_keyframe(&prev_head.payload_bytes)?.to_owned();

        if content.as_str() == prev_content {
            return Err(CoreError::NoChangesDetected);
        }

        let (added, removed) = Self::compute_line_churn(&prev_content, content.as_str());
        let new_version = prev_version.next()?;
        let mut prev_hex_buf = [0u8; COMMIT_HASH_HEX_LEN];
        let prev_hex = prev_head.hash.to_hex7_str(&mut prev_hex_buf);
        let new_hash = CommitHash::compute(prev_hex, author_id, timestamp, &content);

        if !prev_version.is_checkpoint() {
            let rev_delta = Self::encode(content.as_str(), &prev_content)?;
            if let Some(old_head) = history.commits.first_mut() {
                old_head.payload_kind = PayloadKind::ReverseDelta;
                old_head.payload_bytes = rev_delta;
            }
        }

        history.commits.insert(
            0,
            CommitRecord {
                version: new_version,
                hash: new_hash,
                author_id,
                author_name,
                timestamp,
                added,
                removed,
                message,
                payload_kind: PayloadKind::Keyframe,
                payload_bytes: content.into_bytes(),
            },
        );
        Ok(())
    }

    #[must_use]
    pub fn format_unified_diff(before: &str, after: &str) -> String {
        let input = InternedInput::new(before, after);
        let mut diff = Diff::compute(Algorithm::Histogram, &input);
        diff.postprocess_lines(&input);
        let mut config = UnifiedDiffConfig::default();
        config.context_len(DIFF_CONTEXT_LINES);
        diff.unified_diff(&BasicLineDiffPrinter(&input.interner), config, &input)
            .to_string()
    }
}
