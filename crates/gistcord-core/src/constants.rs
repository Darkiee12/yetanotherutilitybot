pub const MAGIC_HISTORY: [u8; 4] = *b"GCRD";
pub const MAGIC_DRAFT: [u8; 4] = *b"GDRF";
pub const FORMAT_VERSION: u8 = 1;
pub const DRAFT_FORMAT_VERSION: u8 = 2;
pub const HEADER_FLAGS_DEFAULT: u8 = 0;
pub const HEADER_FLAG_SPOILER: u8 = 1 << 0;
pub const HEADER_FLAG_READ_ONLY: u8 = 1 << 1;
pub const DRAFT_FLAG_HAS_ANCHOR: u8 = 1 << 0;
pub const MAX_ENCRYPTED_ANCHOR_BYTES: usize = 1024;

pub const PRINCIPAL_KIND_USER: u8 = 0;
pub const PRINCIPAL_KIND_ROLE: u8 = 1;
pub const PAYLOAD_KIND_KEYFRAME: u8 = 0;
pub const PAYLOAD_KIND_REVERSE_DELTA: u8 = 1;
pub const HAS_DEADLINE_NONE: u8 = 0;
pub const HAS_DEADLINE_SOME: u8 = 1;

pub const OP_COPY_FROM_CHILD: u8 = 0x01;
pub const OP_INSERT_PARENT_LINES: u8 = 0x02;

pub const CHECKPOINT_INTERVAL: u32 = 32;
pub const MAX_TITLE_CHARS: usize = 100;
pub const MAX_COMMIT_MSG_CHARS: usize = 100;
pub const MAX_CONTENT_CHARS: usize = 3500;
pub const MAX_COMMITS: usize = 500;
pub const MAX_ALLOWED_EDITORS: usize = 25;
pub const MAX_EXT_CHARS: usize = 12;
pub const V2_TEXT_BUDGET: usize = 4000;
pub const INLINE_EPHEMERAL_CAP: usize = 3800;
pub const MAX_TOP_CONTRIBUTORS: usize = 15;
pub const DEFAULT_LOG_PAGE_SIZE: usize = 10;
pub const MAX_LOG_PAGE_SIZE: usize = 25;
pub const DIFF_CONTEXT_LINES: u32 = 3;
pub const BLAME_MAX_AUTHOR_CHARS: usize = 16;

pub const COMMIT_HASH_BYTES: usize = 4;
pub const COMMIT_HASH_HEX_LEN: usize = 7;
pub const HEX_DIGITS: &[u8; 16] = b"0123456789abcdef";

pub const DEFAULT_EXTENSION: &str = "txt";
pub const MARKDOWN_EXTENSION: &str = "md";
pub const GENESIS_PARENT_HASH: &str = "0000000";
pub const EMPTY_GIST_PLACEHOLDER: &str = "_Empty gist_";
pub const ZERO_WIDTH_SPACE: &str = "\u{200b}";
pub const TRIPLE_BACKTICK: &str = "```";
pub const ESCAPED_TRIPLE_BACKTICK: &str = "`\u{200b}``";
