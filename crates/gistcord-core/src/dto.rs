use serde::{Deserialize, Serialize};

const fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PrincipalKindDto {
    User,
    Role,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrincipalDto {
    pub kind: PrincipalKindDto,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardRenderDto {
    pub header_text: String,
    pub body_text: String,
    pub title: String,
    pub ext: String,
    pub version: u32,
    pub hash: String,
    pub created_by_id: String,
    pub created_by_name: String,
    pub created_at: i64,
    pub updated_by_id: String,
    pub updated_by_name: String,
    pub updated_at: i64,
    pub commit_message: String,
    pub deadline: Option<i64>,
    pub is_read_only: bool,
    pub editable: bool,
    pub spoiler: bool,
    pub allowed_editors: Vec<PrincipalDto>,
    pub commit_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateGistRequest {
    pub title: String,
    pub ext: Option<String>,
    pub content: String,
    pub author_id: String,
    pub author_name: String,
    pub timestamp: i64,
    pub deadline: Option<i64>,
    pub allowed_editors: Vec<PrincipalDto>,
    #[serde(default)]
    pub spoiler: bool,
    #[serde(default = "default_true")]
    pub editable: bool,
    #[serde(default)]
    pub commit_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeadModalData {
    pub title: String,
    pub ext: String,
    pub version: u32,
    pub head_hash: String,
    pub content: String,
    pub created_by_id: String,
    pub created_by_name: String,
    pub deadline: Option<i64>,
    pub allowed_editors: Vec<PrincipalDto>,
    pub editable: bool,
    pub spoiler: bool,
    pub default_commit_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareDraftRequest {
    pub base_hash: String,
    pub author_id: String,
    pub message: Option<String>,
    pub content: String,
    #[serde(default)]
    pub encrypted_anchor: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepareDraftData {
    pub draft_hash: String,
    pub base_hash: String,
    pub head_hash: String,
    pub head_version: u32,
    pub head_moved: bool,
    pub rendered_body: String,
    pub commit_message: String,
    pub title: String,
    pub ext: String,
    pub added: u16,
    pub removed: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftModalData {
    pub draft_hash: String,
    pub base_hash: String,
    pub author_id: String,
    pub message: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted_anchor: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDraftRequest {
    pub author_id: String,
    pub author_name: String,
    pub timestamp: i64,
    pub expected_draft_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSettingsRequest {
    pub title: String,
    pub ext: Option<String>,
    pub deadline: Option<i64>,
    pub allowed_editors: Vec<PrincipalDto>,
    #[serde(default)]
    pub editable: Option<bool>,
    #[serde(default)]
    pub now_unix: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ForkDepthDto {
    Full,
    Shallow,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForkGistRequest {
    pub author_id: String,
    pub author_name: String,
    pub timestamp: i64,
    pub depth: ForkDepthDto,
    #[serde(default)]
    pub title_override: Option<String>,
    #[serde(default)]
    pub target_version: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPublicCardRequest {
    pub now_unix: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffInspectData {
    pub diff_text: String,
    pub char_count: usize,
    pub inline_ok: bool,
    pub title: String,
    pub ext: String,
    pub base_hash: String,
    pub head_hash: String,
    pub head_moved: bool,
    pub added: u16,
    pub removed: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormattedViewData {
    pub formatted_text: String,
    pub raw_content: String,
    pub char_count: usize,
    pub inline_ok: bool,
    pub title: String,
    pub ext: String,
    pub version: u32,
    pub hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectLogRequest {
    pub page: usize,
    pub page_size: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntryDto {
    pub version: u32,
    pub hash: String,
    pub author_id: String,
    pub author_name: String,
    pub timestamp: i64,
    pub added: u16,
    pub removed: u16,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogPageData {
    pub page: usize,
    pub total_pages: usize,
    pub total_commits: u32,
    pub title: String,
    pub ext: String,
    pub formatted_text: String,
    pub entries: Vec<LogEntryDto>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CommitInspectOp {
    Summary,
    Snapshot,
    DiffPrev,
    DiffHead,
    PrepareRevert,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectCommitRequest {
    pub version: u32,
    pub op: CommitInspectOp,
    pub author_id: Option<String>,
    #[serde(default)]
    pub encrypted_anchor: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitInspectData {
    pub version: u32,
    pub hash: String,
    pub author_id: String,
    pub author_name: String,
    pub timestamp: i64,
    pub added: u16,
    pub removed: u16,
    pub message: String,
    pub title: String,
    pub ext: String,
    pub head_version: u32,
    pub head_hash: String,
    pub formatted_text: String,
    pub char_count: usize,
    pub inline_ok: bool,
    pub draft_hash: Option<String>,
    pub revert_message: Option<String>,
    pub rendered_body: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectMetadataRequest {
    pub gzip_bytes: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributorDto {
    pub author_id: String,
    pub author_name: String,
    pub commits: u32,
    pub added: u64,
    pub removed: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetadataInspectData {
    pub title: String,
    pub ext: String,
    pub version: u32,
    pub hash: String,
    pub commit_count: u32,
    pub raw_bytes: usize,
    pub gzip_bytes: usize,
    pub created_by_id: String,
    pub created_by_name: String,
    pub created_at: i64,
    pub updated_by_id: String,
    pub updated_by_name: String,
    pub updated_at: i64,
    pub deadline: Option<i64>,
    pub allowed_editors: Vec<PrincipalDto>,
    pub top_contributors: Vec<ContributorDto>,
    pub extra_contributors: usize,
    pub formatted_text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WasmResponse {
    Card {
        card: CardRenderDto,
    },
    HeadModal {
        data: HeadModalData,
    },
    DraftPrepared {
        data: PrepareDraftData,
    },
    DraftModal {
        data: DraftModalData,
    },
    DiffInspect {
        data: DiffInspectData,
    },
    FormattedView {
        data: FormattedViewData,
    },
    LogPage {
        data: LogPageData,
    },
    CommitInspect {
        data: CommitInspectData,
    },
    MetadataInspect {
        data: MetadataInspectData,
    },
    StaleConflict {
        expected_hash: String,
        head_hash: String,
        head_version: u32,
        head_author_id: String,
        head_author_name: String,
        unsaved_content: String,
        unsaved_message: String,
        inline_ok: bool,
        title: String,
        ext: String,
    },
    Error {
        code: String,
        message: String,
    },
}
