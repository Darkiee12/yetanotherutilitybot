use thiserror::Error;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum CoreError {
    #[error("invalid binary magic header")]
    InvalidMagic,
    #[error("unsupported format version: {0}")]
    UnsupportedVersion(u8),
    #[error("unexpected end of binary input")]
    UnexpectedEof,
    #[error("invalid utf-8 string in binary payload")]
    InvalidUtf8,
    #[error("invalid principal kind: {0}")]
    InvalidPrincipalKind(u8),
    #[error("invalid payload kind: {0}")]
    InvalidPayloadKind(u8),
    #[error("invalid reverse delta opcode: {0}")]
    InvalidDeltaOpcode(u8),
    #[error("invalid file extension: {0}")]
    InvalidExtension(String),
    #[error("title cannot be empty")]
    TitleEmpty,
    #[error("title exceeds {max} characters (got {actual})")]
    TitleTooLong { max: usize, actual: usize },
    #[error("commit message exceeds {max} characters (got {actual})")]
    CommitMessageTooLong { max: usize, actual: usize },
    #[error("content exceeds {max} characters (got {actual})")]
    ContentTooLong { max: usize, actual: usize },
    #[error("commit limit of {max} reached")]
    MaxCommitsReached { max: usize },
    #[error("too many allowed editors (max {max}, got {actual})")]
    TooManyAllowedEditors { max: usize, actual: usize },
    #[error("display budget of {max} characters exceeded (got {actual})")]
    DisplayBudgetExceeded { max: usize, actual: usize },
    #[error("no changes detected compared to current HEAD")]
    NoChangesDetected,
    #[error(
        "stale base hash: expected {expected}, latest HEAD is v{head_version} ({actual}) by {head_author_name}@{head_author_id}"
    )]
    StaleBaseHash {
        expected: String,
        actual: String,
        head_version: u32,
        head_author_id: u64,
        head_author_name: String,
    },
    #[error("commit version {0} not found")]
    VersionNotFound(u32),
    #[error("corrupt reverse delta: {0}")]
    CorruptDelta(String),
    #[error("binary field length overflow")]
    LengthOverflow,
    #[error("history contains zero commits")]
    EmptyHistory,
    #[error("invalid snowflake id: {0}")]
    InvalidSnowflake(String),
    #[error("invalid request json: {0}")]
    InvalidJson(String),
    #[error("encrypted anchor exceeds {max} bytes (got {actual})")]
    AnchorTooLarge { max: usize, actual: usize },
    #[error("invalid draft header flags: {0}")]
    InvalidDraftFlags(u8),
}

impl From<serde_json::Error> for CoreError {
    fn from(value: serde_json::Error) -> Self {
        Self::InvalidJson(value.to_string())
    }
}

impl CoreError {
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::InvalidMagic => "invalidMagic",
            Self::UnsupportedVersion(_) => "unsupportedVersion",
            Self::UnexpectedEof => "unexpectedEof",
            Self::InvalidUtf8 => "invalidUtf8",
            Self::InvalidPrincipalKind(_) => "invalidPrincipalKind",
            Self::InvalidPayloadKind(_) => "invalidPayloadKind",
            Self::InvalidDeltaOpcode(_) => "invalidDeltaOpcode",
            Self::InvalidExtension(_) => "invalidExtension",
            Self::TitleEmpty => "titleEmpty",
            Self::TitleTooLong { .. } => "titleTooLong",
            Self::CommitMessageTooLong { .. } => "commitMessageTooLong",
            Self::ContentTooLong { .. } => "contentTooLong",
            Self::MaxCommitsReached { .. } => "maxCommitsReached",
            Self::TooManyAllowedEditors { .. } => "tooManyAllowedEditors",
            Self::DisplayBudgetExceeded { .. } => "displayBudgetExceeded",
            Self::NoChangesDetected => "noChangesDetected",
            Self::StaleBaseHash { .. } => "staleBaseHash",
            Self::VersionNotFound(_) => "versionNotFound",
            Self::CorruptDelta(_) => "corruptDelta",
            Self::LengthOverflow => "lengthOverflow",
            Self::EmptyHistory => "emptyHistory",
            Self::InvalidSnowflake(_) => "invalidSnowflake",
            Self::InvalidJson(_) => "invalidJson",
            Self::AnchorTooLarge { .. } => "anchorTooLarge",
            Self::InvalidDraftFlags(_) => "invalidDraftFlags",
        }
    }
}
