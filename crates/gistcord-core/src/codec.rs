use crate::constants::{
    COMMIT_HASH_BYTES, DRAFT_FLAG_HAS_ANCHOR, DRAFT_FORMAT_VERSION, FORMAT_VERSION,
    HAS_DEADLINE_NONE, HAS_DEADLINE_SOME, HEADER_FLAGS_DEFAULT, HEADER_FLAG_READ_ONLY, HEADER_FLAG_SPOILER,
    MAGIC_DRAFT, MAGIC_HISTORY,
    MAX_ALLOWED_EDITORS, MAX_COMMITS, MAX_ENCRYPTED_ANCHOR_BYTES, PAYLOAD_KIND_KEYFRAME,
    PAYLOAD_KIND_REVERSE_DELTA,
};
use crate::delta::ReverseDelta;
use crate::domain::{
    AllowedEditors, CommitHash, CommitMessage, DiscordId, Extension, GistContent, Principal,
    PrincipalKind, Title, Version,
};
use crate::error::CoreError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PayloadKind {
    Keyframe,
    ReverseDelta,
}

impl PayloadKind {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub const fn from_u8(value: u8) -> Result<Self, CoreError> {
        match value {
            PAYLOAD_KIND_KEYFRAME => Ok(Self::Keyframe),
            PAYLOAD_KIND_REVERSE_DELTA => Ok(Self::ReverseDelta),
            other => Err(CoreError::InvalidPayloadKind(other)),
        }
    }

    #[must_use]
    pub const fn as_u8(self) -> u8 {
        match self {
            Self::Keyframe => PAYLOAD_KIND_KEYFRAME,
            Self::ReverseDelta => PAYLOAD_KIND_REVERSE_DELTA,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Metadata {
    pub title: Title,
    pub ext: Extension,
    pub created_by_id: DiscordId,
    pub created_by_name: String,
    pub created_at: i64,
    pub deadline: Option<i64>,
    pub allowed_editors: AllowedEditors,
    pub spoiler: bool,
    pub editable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MetadataRef<'a> {
    pub title: &'a str,
    pub ext: &'a str,
    pub created_by_id: DiscordId,
    pub created_by_name: &'a str,
    pub created_at: i64,
    pub deadline: Option<i64>,
    pub allowed_editors: AllowedEditors,
    pub spoiler: bool,
    pub editable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitRecord {
    pub version: Version,
    pub hash: CommitHash,
    pub author_id: DiscordId,
    pub author_name: String,
    pub timestamp: i64,
    pub added: u16,
    pub removed: u16,
    pub message: CommitMessage,
    pub payload_kind: PayloadKind,
    pub payload_bytes: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CommitHeader<'a> {
    pub version: Version,
    pub hash: CommitHash,
    pub author_id: DiscordId,
    pub author_name: &'a str,
    pub timestamp: i64,
    pub added: u16,
    pub removed: u16,
    pub message: &'a str,
    pub payload_kind: PayloadKind,
    pub payload_bytes: &'a [u8],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryFile {
    pub metadata: Metadata,
    pub commits: Vec<CommitRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DraftFile {
    pub base_hash: CommitHash,
    pub author_id: DiscordId,
    pub message: CommitMessage,
    pub content: GistContent,
    pub encrypted_anchor: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy)]
pub struct HistoryHeader {
    pub format_version: u8,
    pub flags: u8,
    pub commit_count: u32,
    pub head_offset: u32,
}

#[derive(Debug)]
pub struct ByteReader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> ByteReader<'a> {
    #[must_use]
    pub const fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub const fn set_position(&mut self, pos: usize) -> Result<(), CoreError> {
        if pos > self.buf.len() {
            return Err(CoreError::UnexpectedEof);
        }
        self.pos = pos;
        Ok(())
    }

    #[must_use]
    pub const fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_bytes(&mut self, len: usize) -> Result<&'a [u8], CoreError> {
        let end = self.pos.checked_add(len).ok_or(CoreError::UnexpectedEof)?;
        let slice = self
            .buf
            .get(self.pos..end)
            .ok_or(CoreError::UnexpectedEof)?;
        self.pos = end;
        Ok(slice)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_array<const N: usize>(&mut self) -> Result<[u8; N], CoreError> {
        let slice = self.read_bytes(N)?;
        let mut out = [0u8; N];
        out.copy_from_slice(slice);
        Ok(out)
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_u8(&mut self) -> Result<u8, CoreError> {
        Ok(self.read_array::<1>()?[0])
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if the buffer ends unexpectedly.
    pub fn read_u16(&mut self) -> Result<u16, CoreError> {
        Ok(u16::from_le_bytes(self.read_array::<2>()?))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_u32(&mut self) -> Result<u32, CoreError> {
        Ok(u32::from_le_bytes(self.read_array::<4>()?))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if the buffer ends unexpectedly.
    pub fn read_u64(&mut self) -> Result<u64, CoreError> {
        Ok(u64::from_le_bytes(self.read_array::<8>()?))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_i64(&mut self) -> Result<i64, CoreError> {
        Ok(i64::from_le_bytes(self.read_array::<8>()?))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if the buffer ends unexpectedly or contains invalid UTF-8.
    pub fn read_str(&mut self) -> Result<&'a str, CoreError> {
        let len = usize::from(self.read_u16()?);
        let bytes = self.read_bytes(len)?;
        std::str::from_utf8(bytes).map_err(|_| CoreError::InvalidUtf8)
    }
}

#[derive(Debug)]
pub struct ByteWriter {
    buf: Vec<u8>,
}

impl ByteWriter {
    #[must_use]
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: Vec::with_capacity(cap),
        }
    }

    #[must_use]
    pub fn into_vec(self) -> Vec<u8> {
        self.buf
    }

    #[must_use]
    pub const fn len(&self) -> usize {
        self.buf.len()
    }

    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    pub fn write_u8(&mut self, value: u8) {
        self.buf.push(value);
    }

    pub fn write_u16(&mut self, value: u16) {
        self.buf.extend_from_slice(&value.to_le_bytes());
    }

    pub fn write_u32(&mut self, value: u32) {
        self.buf.extend_from_slice(&value.to_le_bytes());
    }

    pub fn write_u64(&mut self, value: u64) {
        self.buf.extend_from_slice(&value.to_le_bytes());
    }

    pub fn write_i64(&mut self, value: i64) {
        self.buf.extend_from_slice(&value.to_le_bytes());
    }

    pub fn write_bytes(&mut self, bytes: &[u8]) {
        self.buf.extend_from_slice(bytes);
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn write_str(&mut self, value: &str) -> Result<(), CoreError> {
        let len = u16::try_from(value.len()).map_err(|_| CoreError::LengthOverflow)?;
        self.write_u16(len);
        self.write_bytes(value.as_bytes());
        Ok(())
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn patch_u32(&mut self, offset: usize, value: u32) -> Result<(), CoreError> {
        let end = offset.checked_add(4).ok_or(CoreError::LengthOverflow)?;
        let target = self
            .buf
            .get_mut(offset..end)
            .ok_or(CoreError::LengthOverflow)?;
        target.copy_from_slice(&value.to_le_bytes());
        Ok(())
    }
}

#[derive(Debug)]
pub struct HistoryArchive;

impl HistoryArchive {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_header(reader: &mut ByteReader<'_>) -> Result<HistoryHeader, CoreError> {
        let magic = reader.read_array::<4>()?;
        if magic != MAGIC_HISTORY {
            return Err(CoreError::InvalidMagic);
        }
        let format_version = reader.read_u8()?;
        if format_version != FORMAT_VERSION {
            return Err(CoreError::UnsupportedVersion(format_version));
        }
        let flags = reader.read_u8()?;
        let commit_count = reader.read_u32()?;
        let head_offset = reader.read_u32()?;
        if commit_count == 0 {
            return Err(CoreError::EmptyHistory);
        }
        let count_usize = usize::try_from(commit_count).map_err(|_| CoreError::LengthOverflow)?;
        if count_usize > MAX_COMMITS {
            return Err(CoreError::MaxCommitsReached { max: MAX_COMMITS });
        }
        Ok(HistoryHeader {
            format_version,
            flags,
            commit_count,
            head_offset,
        })
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_metadata_ref<'a>(
        reader: &mut ByteReader<'a>,
        flags: u8,
    ) -> Result<MetadataRef<'a>, CoreError> {
        let title = reader.read_str()?;
        let ext = reader.read_str()?;
        let created_by_id = DiscordId::from_u64(reader.read_u64()?);
        let created_by_name = reader.read_str()?;
        let created_at = reader.read_i64()?;
        let has_deadline = reader.read_u8()?;
        let deadline = match has_deadline {
            HAS_DEADLINE_NONE => None,
            HAS_DEADLINE_SOME => Some(reader.read_i64()?),
            other => return Err(CoreError::UnsupportedVersion(other)),
        };
        let allowed_count = usize::from(reader.read_u8()?);
        if allowed_count > MAX_ALLOWED_EDITORS {
            return Err(CoreError::TooManyAllowedEditors {
                max: MAX_ALLOWED_EDITORS,
                actual: allowed_count,
            });
        }
        let mut allowed_editors = Vec::with_capacity(allowed_count);
        for _ in 0..allowed_count {
            let kind = PrincipalKind::from_u8(reader.read_u8()?)?;
            let id = DiscordId::from_u64(reader.read_u64()?);
            allowed_editors.push(Principal { kind, id });
        }
        Ok(MetadataRef {
            title,
            ext,
            created_by_id,
            created_by_name,
            created_at,
            deadline,
            allowed_editors: AllowedEditors::from_trusted(allowed_editors),
            spoiler: (flags & HEADER_FLAG_SPOILER) != 0,
            editable: (flags & HEADER_FLAG_READ_ONLY) == 0,
        })
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_commit_header<'a>(
        reader: &mut ByteReader<'a>,
    ) -> Result<CommitHeader<'a>, CoreError> {
        let version = Version::from_u32(reader.read_u32()?)?;
        let hash = CommitHash::from_bytes(reader.read_array::<COMMIT_HASH_BYTES>()?);
        let author_id = DiscordId::from_u64(reader.read_u64()?);
        let author_name = reader.read_str()?;
        let timestamp = reader.read_i64()?;
        let added = reader.read_u16()?;
        let removed = reader.read_u16()?;
        let message = reader.read_str()?;
        let payload_kind = PayloadKind::from_u8(reader.read_u8()?)?;
        let payload_len =
            usize::try_from(reader.read_u32()?).map_err(|_| CoreError::LengthOverflow)?;
        let payload_bytes = reader.read_bytes(payload_len)?;
        Ok(CommitHeader {
            version,
            hash,
            author_id,
            author_name,
            timestamp,
            added,
            removed,
            message,
            payload_kind,
            payload_bytes,
        })
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn read_head(
        bytes: &[u8],
    ) -> Result<(HistoryHeader, MetadataRef<'_>, CommitHeader<'_>), CoreError> {
        let mut reader = ByteReader::new(bytes);
        let header = Self::read_header(&mut reader)?;
        let metadata = Self::read_metadata_ref(&mut reader, header.flags)?;
        let head_offset =
            usize::try_from(header.head_offset).map_err(|_| CoreError::LengthOverflow)?;
        reader.set_position(head_offset)?;
        let head = Self::read_commit_header(&mut reader)?;
        Ok((header, metadata, head))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn scan_headers(
        bytes: &[u8],
    ) -> Result<(HistoryHeader, MetadataRef<'_>, Vec<CommitHeader<'_>>), CoreError> {
        let mut reader = ByteReader::new(bytes);
        let header = Self::read_header(&mut reader)?;
        let metadata = Self::read_metadata_ref(&mut reader, header.flags)?;
        let head_offset =
            usize::try_from(header.head_offset).map_err(|_| CoreError::LengthOverflow)?;
        reader.set_position(head_offset)?;
        let count = usize::try_from(header.commit_count).map_err(|_| CoreError::LengthOverflow)?;
        let mut commits = Vec::with_capacity(count);
        for _ in 0..count {
            commits.push(Self::read_commit_header(&mut reader)?);
        }
        Ok((header, metadata, commits))
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn decode(bytes: &[u8]) -> Result<HistoryFile, CoreError> {
        let (_, meta_ref, headers) = Self::scan_headers(bytes)?;
        let metadata = Metadata {
            title: Title::from_trusted(meta_ref.title.to_owned()),
            ext: Extension::from_trusted(meta_ref.ext.to_owned()),
            created_by_id: meta_ref.created_by_id,
            created_by_name: meta_ref.created_by_name.to_owned(),
            created_at: meta_ref.created_at,
            deadline: meta_ref.deadline,
            allowed_editors: meta_ref.allowed_editors,
            spoiler: meta_ref.spoiler,
            editable: meta_ref.editable,
        };
        let mut commits = Vec::with_capacity(headers.len());
        for h in headers {
            commits.push(CommitRecord {
                version: h.version,
                hash: h.hash,
                author_id: h.author_id,
                author_name: h.author_name.to_owned(),
                timestamp: h.timestamp,
                added: h.added,
                removed: h.removed,
                message: CommitMessage::from_trusted(h.message.to_owned()),
                payload_kind: h.payload_kind,
                payload_bytes: h.payload_bytes.to_vec(),
            });
        }
        Ok(HistoryFile { metadata, commits })
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn encode(history: &HistoryFile) -> Result<Vec<u8>, CoreError> {
        if history.commits.is_empty() {
            return Err(CoreError::EmptyHistory);
        }
        if history.commits.len() > MAX_COMMITS {
            return Err(CoreError::MaxCommitsReached { max: MAX_COMMITS });
        }

        let estimated = 256
            + history
                .commits
                .iter()
                .map(|c| {
                    48 + c.author_name.len() + c.message.as_str().len() + c.payload_bytes.len()
                })
                .sum::<usize>();
        let mut writer = ByteWriter::with_capacity(estimated);

        writer.write_bytes(&MAGIC_HISTORY);
        writer.write_u8(FORMAT_VERSION);
        let mut flags = 0u8;
        if history.metadata.spoiler {
            flags |= HEADER_FLAG_SPOILER;
        }
        if !history.metadata.editable {
            flags |= HEADER_FLAG_READ_ONLY;
        }
        writer.write_u8(flags);
        let commit_count =
            u32::try_from(history.commits.len()).map_err(|_| CoreError::LengthOverflow)?;
        writer.write_u32(commit_count);
        let head_offset_pos = writer.len();
        writer.write_u32(0);

        writer.write_str(history.metadata.title.as_str())?;
        writer.write_str(history.metadata.ext.as_str())?;
        writer.write_u64(history.metadata.created_by_id.as_u64());
        writer.write_str(&history.metadata.created_by_name)?;
        writer.write_i64(history.metadata.created_at);
        match history.metadata.deadline {
            None => writer.write_u8(HAS_DEADLINE_NONE),
            Some(ts) => {
                writer.write_u8(HAS_DEADLINE_SOME);
                writer.write_i64(ts);
            }
        }
        let editors = history.metadata.allowed_editors.as_slice();
        let allowed_count = u8::try_from(editors.len()).map_err(|_| CoreError::LengthOverflow)?;
        writer.write_u8(allowed_count);
        for entry in editors {
            writer.write_u8(entry.kind.as_u8());
            writer.write_u64(entry.id.as_u64());
        }

        let head_offset = u32::try_from(writer.len()).map_err(|_| CoreError::LengthOverflow)?;
        writer.patch_u32(head_offset_pos, head_offset)?;

        for commit in &history.commits {
            writer.write_u32(commit.version.get());
            writer.write_bytes(&commit.hash.as_bytes());
            writer.write_u64(commit.author_id.as_u64());
            writer.write_str(&commit.author_name)?;
            writer.write_i64(commit.timestamp);
            writer.write_u16(commit.added);
            writer.write_u16(commit.removed);
            writer.write_str(commit.message.as_str())?;
            writer.write_u8(commit.payload_kind.as_u8());
            let payload_len =
                u32::try_from(commit.payload_bytes.len()).map_err(|_| CoreError::LengthOverflow)?;
            writer.write_u32(payload_len);
            writer.write_bytes(&commit.payload_bytes);
        }

        Ok(writer.into_vec())
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn push_commit_bytes(
        history_bytes: &[u8],
        author_id: DiscordId,
        author_name: &str,
        timestamp: i64,
        message: &CommitMessage,
        content: &GistContent,
    ) -> Result<(Vec<u8>, Version, CommitHash, u32), CoreError> {
        let mut reader = ByteReader::new(history_bytes);
        let header = Self::read_header(&mut reader)?;
        let count_usize =
            usize::try_from(header.commit_count).map_err(|_| CoreError::LengthOverflow)?;
        if count_usize >= MAX_COMMITS {
            return Err(CoreError::MaxCommitsReached { max: MAX_COMMITS });
        }
        let head_offset =
            usize::try_from(header.head_offset).map_err(|_| CoreError::LengthOverflow)?;
        reader.set_position(head_offset)?;
        let prev_head = Self::read_commit_header(&mut reader)?;
        let tail_start = history_bytes.len().saturating_sub(reader.remaining());

        let prev_content =
            std::str::from_utf8(prev_head.payload_bytes).map_err(|_| CoreError::InvalidUtf8)?;
        if content.as_str() == prev_content {
            return Err(CoreError::NoChangesDetected);
        }

        let (added, removed) = ReverseDelta::compute_line_churn(prev_content, content.as_str());
        let new_version = prev_head.version.next()?;
        let mut prev_hex_buf = [0u8; crate::constants::COMMIT_HASH_HEX_LEN];
        let prev_hex = prev_head.hash.to_hex7_str(&mut prev_hex_buf);
        let new_hash = CommitHash::compute(prev_hex, author_id, timestamp, content);

        let (prev_payload_kind, prev_delta_storage): (PayloadKind, Option<Vec<u8>>) =
            if prev_head.version.is_checkpoint() {
                (PayloadKind::Keyframe, None)
            } else {
                let delta = ReverseDelta::encode(content.as_str(), prev_content)?;
                (PayloadKind::ReverseDelta, Some(delta))
            };
        let prev_payload_slice = prev_delta_storage
            .as_deref()
            .unwrap_or(prev_head.payload_bytes);

        let new_count = header
            .commit_count
            .checked_add(1)
            .ok_or(CoreError::LengthOverflow)?;
        let metadata_slice = history_bytes
            .get(14..head_offset)
            .ok_or(CoreError::UnexpectedEof)?;
        let tail_slice = history_bytes
            .get(tail_start..)
            .ok_or(CoreError::UnexpectedEof)?;

        let estimated = history_bytes.len() + content.as_bytes().len() + 128;
        let mut writer = ByteWriter::with_capacity(estimated);
        writer.write_bytes(&MAGIC_HISTORY);
        writer.write_u8(FORMAT_VERSION);
        writer.write_u8(header.flags);
        writer.write_u32(new_count);
        writer.write_u32(header.head_offset);
        writer.write_bytes(metadata_slice);

        writer.write_u32(new_version.get());
        writer.write_bytes(&new_hash.as_bytes());
        writer.write_u64(author_id.as_u64());
        writer.write_str(author_name)?;
        writer.write_i64(timestamp);
        writer.write_u16(added);
        writer.write_u16(removed);
        writer.write_str(message.as_str())?;
        writer.write_u8(PayloadKind::Keyframe.as_u8());
        let new_payload_len =
            u32::try_from(content.as_bytes().len()).map_err(|_| CoreError::LengthOverflow)?;
        writer.write_u32(new_payload_len);
        writer.write_bytes(content.as_bytes());

        writer.write_u32(prev_head.version.get());
        writer.write_bytes(&prev_head.hash.as_bytes());
        writer.write_u64(prev_head.author_id.as_u64());
        writer.write_str(prev_head.author_name)?;
        writer.write_i64(prev_head.timestamp);
        writer.write_u16(prev_head.added);
        writer.write_u16(prev_head.removed);
        writer.write_str(prev_head.message)?;
        writer.write_u8(prev_payload_kind.as_u8());
        let prev_payload_len =
            u32::try_from(prev_payload_slice.len()).map_err(|_| CoreError::LengthOverflow)?;
        writer.write_u32(prev_payload_len);
        writer.write_bytes(prev_payload_slice);

        writer.write_bytes(tail_slice);
        Ok((writer.into_vec(), new_version, new_hash, new_count))
    }
}

#[derive(Debug)]
pub struct DraftArchive;

impl DraftArchive {
    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn encode(draft: &DraftFile) -> Result<Vec<u8>, CoreError> {
        let anchor_extra = match draft.encrypted_anchor.as_ref() {
            Some(anchor) => {
                if anchor.len() > MAX_ENCRYPTED_ANCHOR_BYTES {
                    return Err(CoreError::AnchorTooLarge {
                        max: MAX_ENCRYPTED_ANCHOR_BYTES,
                        actual: anchor.len(),
                    });
                }
                2 + anchor.len()
            }
            None => 0,
        };
        let flags = if draft.encrypted_anchor.is_some() {
            DRAFT_FLAG_HAS_ANCHOR
        } else {
            HEADER_FLAGS_DEFAULT
        };
        let mut writer = ByteWriter::with_capacity(
            32 + draft.message.as_str().len() + draft.content.as_bytes().len() + anchor_extra,
        );
        writer.write_bytes(&MAGIC_DRAFT);
        writer.write_u8(DRAFT_FORMAT_VERSION);
        writer.write_u8(flags);
        writer.write_bytes(&draft.base_hash.as_bytes());
        writer.write_u64(draft.author_id.as_u64());
        writer.write_str(draft.message.as_str())?;
        writer.write_str(draft.content.as_str())?;
        if let Some(anchor) = draft.encrypted_anchor.as_ref() {
            let anchor_len = u16::try_from(anchor.len()).map_err(|_| CoreError::LengthOverflow)?;
            writer.write_u16(anchor_len);
            writer.write_bytes(anchor);
        }
        Ok(writer.into_vec())
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn decode(bytes: &[u8]) -> Result<DraftFile, CoreError> {
        let mut reader = ByteReader::new(bytes);
        let magic = reader.read_array::<4>()?;
        if magic != MAGIC_DRAFT {
            return Err(CoreError::InvalidMagic);
        }
        let format_version = reader.read_u8()?;
        if format_version != DRAFT_FORMAT_VERSION {
            return Err(CoreError::UnsupportedVersion(format_version));
        }
        let flags = reader.read_u8()?;
        if flags & !DRAFT_FLAG_HAS_ANCHOR != 0 {
            return Err(CoreError::InvalidDraftFlags(flags));
        }
        let base_hash = CommitHash::from_bytes(reader.read_array::<COMMIT_HASH_BYTES>()?);
        let author_id = DiscordId::from_u64(reader.read_u64()?);
        let message = CommitMessage::parse_strict(reader.read_str()?)?;
        let content = GistContent::parse(reader.read_str()?)?;
        let encrypted_anchor = if flags & DRAFT_FLAG_HAS_ANCHOR != 0 {
            let anchor_len = usize::from(reader.read_u16()?);
            if anchor_len > MAX_ENCRYPTED_ANCHOR_BYTES {
                return Err(CoreError::AnchorTooLarge {
                    max: MAX_ENCRYPTED_ANCHOR_BYTES,
                    actual: anchor_len,
                });
            }
            Some(reader.read_bytes(anchor_len)?.to_vec())
        } else {
            None
        };
        if reader.remaining() != 0 {
            return Err(CoreError::CorruptDelta(
                "trailing bytes in draft".to_owned(),
            ));
        }
        Ok(DraftFile {
            base_hash,
            author_id,
            message,
            content,
            encrypted_anchor,
        })
    }
}
