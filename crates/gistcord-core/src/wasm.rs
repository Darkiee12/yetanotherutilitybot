use wasm_bindgen::prelude::wasm_bindgen;

use crate::blame::BlameEngine;
use crate::codec::{
    CommitHeader, CommitRecord, DraftArchive, DraftFile, HistoryArchive, HistoryFile, Metadata,
    MetadataRef, PayloadKind,
};
use crate::constants::{
    DEFAULT_LOG_PAGE_SIZE, GENESIS_PARENT_HASH, INLINE_EPHEMERAL_CAP, MAX_COMMITS,
};
use crate::delta::ReverseDelta;
use crate::domain::{
    AllowedEditors, CommitHash, CommitMessage, DiscordId, Extension, GistContent, Title, Version,
};
use crate::dto::{
    CommitDraftRequest, CommitInspectData, CommitInspectOp, CreateGistRequest, DiffInspectData,
    DraftModalData, ForkDepthDto, ForkGistRequest, FormattedViewData, HeadModalData,
    InspectCommitRequest, InspectLogRequest, InspectMetadataRequest, LogPageData,
    MetadataInspectData, PrepareDraftData, PrepareDraftRequest, RenderPublicCardRequest,
    UpdateSettingsRequest, WasmResponse,
};
use crate::error::CoreError;
use crate::render::Renderer;

fn pack_output(response: &WasmResponse, binary: Option<&[u8]>) -> Vec<u8> {
    let json = serde_json::to_vec(response).unwrap_or_else(|_| {
        br#"{"kind":"error","code":"serialization","message":"failed to serialize response"}"#
            .to_vec()
    });
    let json_len = u32::try_from(json.len()).unwrap_or(0);
    let bin_len = binary.map_or(0, <[u8]>::len);
    let mut out = Vec::with_capacity(4 + json.len() + bin_len);
    out.extend_from_slice(&json_len.to_le_bytes());
    out.extend_from_slice(&json);
    if let Some(bytes) = binary {
        out.extend_from_slice(bytes);
    }
    out
}

fn error_response(err: &CoreError) -> WasmResponse {
    WasmResponse::Error {
        code: err.code().to_owned(),
        message: err.to_string(),
    }
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn create_gist_impl(req_json: &str) -> Result<(WasmResponse, Vec<u8>), CoreError> {
    let req: CreateGistRequest = serde_json::from_str(req_json)?;
    let title = Title::parse(&req.title)?;
    let ext = Extension::parse(req.ext.as_deref())?;
    let author_id = DiscordId::parse(&req.author_id)?;
    let allowed_editors = AllowedEditors::parse(&req.allowed_editors)?;
    let content = GistContent::parse(&req.content)?;

    let commit_msg = match req.commit_message.as_deref() {
        Some(raw) if !raw.trim().is_empty() => {
            CommitMessage::parse_or_default(Some(raw), &title, &ext)?
        }
        _ => CommitMessage::initial_for(&title, &ext),
    };
    let hash = CommitHash::compute(GENESIS_PARENT_HASH, author_id, req.timestamp, &content);
    let added = content.line_count();

    let meta_ref = MetadataRef {
        title: title.as_str(),
        ext: ext.as_str(),
        created_by_id: author_id,
        created_by_name: &req.author_name,
        created_at: req.timestamp,
        deadline: req.deadline,
        allowed_editors: allowed_editors.clone(),
        spoiler: req.spoiler,
        editable: req.editable,
    };
    let head_ref = CommitHeader {
        version: Version::FIRST,
        hash,
        author_id,
        author_name: &req.author_name,
        timestamp: req.timestamp,
        added,
        removed: 0,
        message: commit_msg.as_str(),
        payload_kind: PayloadKind::Keyframe,
        payload_bytes: content.as_bytes(),
    };

    let card = Renderer::public_card(&meta_ref, &head_ref, 1, content.as_str(), req.timestamp)?;

    let history = HistoryFile {
        metadata: Metadata {
            title,
            ext,
            created_by_id: author_id,
            created_by_name: req.author_name.clone(),
            created_at: req.timestamp,
            deadline: req.deadline,
            allowed_editors,
            spoiler: req.spoiler,
            editable: req.editable,
        },
        commits: vec![CommitRecord {
            version: Version::FIRST,
            hash,
            author_id,
            author_name: req.author_name,
            timestamp: req.timestamp,
            added,
            removed: 0,
            message: commit_msg,
            payload_kind: PayloadKind::Keyframe,
            payload_bytes: content.into_bytes(),
        }],
    };
    let bytes = HistoryArchive::encode(&history)?;
    Ok((WasmResponse::Card { card }, bytes))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn read_head_for_modal_impl(history_bytes: &[u8]) -> Result<WasmResponse, CoreError> {
    let (_, metadata, head) = HistoryArchive::read_head(history_bytes)?;
    let content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    let title = Title::from_trusted(metadata.title.to_owned());
    let ext = Extension::from_trusted(metadata.ext.to_owned());
    let default_msg = CommitMessage::default_for(&title, &ext);

    Ok(WasmResponse::HeadModal {
        data: HeadModalData {
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            version: head.version.get(),
            head_hash: head.hash.to_hex7_string(),
            content: content.to_owned(),
            created_by_id: metadata.created_by_id.to_string(),
            created_by_name: metadata.created_by_name.to_owned(),
            deadline: metadata.deadline,
            allowed_editors: metadata.allowed_editors.to_dtos(),
            editable: metadata.editable,
            spoiler: metadata.spoiler,
            default_commit_message: default_msg.as_str().to_owned(),
        },
    })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn prepare_draft_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<(WasmResponse, Vec<u8>), CoreError> {
    let req: PrepareDraftRequest = serde_json::from_str(req_json)?;
    let (header, metadata, head) = HistoryArchive::read_head(history_bytes)?;
    if usize::try_from(header.commit_count).unwrap_or(usize::MAX) >= MAX_COMMITS {
        return Err(CoreError::MaxCommitsReached { max: MAX_COMMITS });
    }
    let author_id = DiscordId::parse(&req.author_id)?;
    let content = GistContent::parse(&req.content)?;
    let head_content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    let head_moved = !head.hash.matches_hex7(&req.base_hash);

    if !head_moved && content.as_str() == head_content {
        return Err(CoreError::NoChangesDetected);
    }

    let title = Title::from_trusted(metadata.title.to_owned());
    let ext = Extension::from_trusted(metadata.ext.to_owned());
    let commit_message = CommitMessage::parse_or_default(req.message.as_deref(), &title, &ext)?;

    let preview_version = head.version.next()?;
    let preview_header = CommitHeader {
        version: preview_version,
        hash: head.hash,
        author_id,
        author_name: head.author_name,
        timestamp: head.timestamp,
        added: 0,
        removed: 0,
        message: commit_message.as_str(),
        payload_kind: PayloadKind::Keyframe,
        payload_bytes: content.as_bytes(),
    };
    let rendered = Renderer::public_card(
        &metadata,
        &preview_header,
        header.commit_count.saturating_add(1),
        content.as_str(),
        head.timestamp,
    )?;

    let base_hash = if head_moved {
        let (_, _, commits) = HistoryArchive::scan_headers(history_bytes)?;
        commits
            .iter()
            .find(|c| c.hash.matches_hex7(&req.base_hash))
            .map_or(head.hash, |c| c.hash)
    } else {
        head.hash
    };

    let (added, removed) = ReverseDelta::compute_line_churn(head_content, content.as_str());
    let draft = DraftFile {
        base_hash,
        author_id,
        message: commit_message.clone(),
        content,
        encrypted_anchor: req.encrypted_anchor,
    };
    let draft_bytes = DraftArchive::encode(&draft)?;
    let draft_hash = CommitHash::draft_hex7(&draft_bytes);

    Ok((
        WasmResponse::DraftPrepared {
            data: PrepareDraftData {
                draft_hash,
                base_hash: base_hash.to_hex7_string(),
                head_hash: head.hash.to_hex7_string(),
                head_version: head.version.get(),
                head_moved,
                rendered_body: rendered.body_text,
                commit_message: commit_message.as_str().to_owned(),
                title: metadata.title.to_owned(),
                ext: metadata.ext.to_owned(),
                added,
                removed,
            },
        },
        draft_bytes,
    ))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn read_draft_for_modal_impl(draft_bytes: &[u8]) -> Result<WasmResponse, CoreError> {
    let draft = DraftArchive::decode(draft_bytes)?;
    let draft_hash = CommitHash::draft_hex7(draft_bytes);
    Ok(WasmResponse::DraftModal {
        data: DraftModalData {
            draft_hash,
            base_hash: draft.base_hash.to_hex7_string(),
            author_id: draft.author_id.to_string(),
            message: draft.message.as_str().to_owned(),
            content: draft.content.as_str().to_owned(),
            encrypted_anchor: draft.encrypted_anchor,
        },
    })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn commit_draft_impl(
    history_bytes: &[u8],
    draft_bytes: &[u8],
    req_json: &str,
) -> Result<(WasmResponse, Option<Vec<u8>>), CoreError> {
    let req: CommitDraftRequest = serde_json::from_str(req_json)?;
    let actual_draft_hash = CommitHash::draft_hex7(draft_bytes);
    if !req.expected_draft_hash.is_empty() && actual_draft_hash != req.expected_draft_hash {
        return Err(CoreError::CorruptDelta("draft hash mismatch".to_owned()));
    }

    let draft = DraftArchive::decode(draft_bytes)?;
    let (_, metadata, head) = HistoryArchive::read_head(history_bytes)?;
    let author_id = DiscordId::parse(&req.author_id)?;

    if draft.base_hash != head.hash {
        let inline_ok = draft.content.as_str().chars().count() <= INLINE_EPHEMERAL_CAP;
        return Ok((
            WasmResponse::StaleConflict {
                expected_hash: draft.base_hash.to_hex7_string(),
                head_hash: head.hash.to_hex7_string(),
                head_version: head.version.get(),
                head_author_id: head.author_id.to_string(),
                head_author_name: head.author_name.to_owned(),
                unsaved_content: draft.content.as_str().to_owned(),
                unsaved_message: draft.message.as_str().to_owned(),
                inline_ok,
                title: metadata.title.to_owned(),
                ext: metadata.ext.to_owned(),
            },
            None,
        ));
    }

    let (out_bytes, new_version, new_hash, new_count) = HistoryArchive::push_commit_bytes(
        history_bytes,
        author_id,
        &req.author_name,
        req.timestamp,
        &draft.message,
        &draft.content,
    )?;

    let new_head_ref = CommitHeader {
        version: new_version,
        hash: new_hash,
        author_id,
        author_name: &req.author_name,
        timestamp: req.timestamp,
        added: 0,
        removed: 0,
        message: draft.message.as_str(),
        payload_kind: PayloadKind::Keyframe,
        payload_bytes: draft.content.as_bytes(),
    };
    let card = Renderer::public_card(
        &metadata,
        &new_head_ref,
        new_count,
        draft.content.as_str(),
        req.timestamp,
    )?;
    Ok((WasmResponse::Card { card }, Some(out_bytes)))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn update_settings_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<(WasmResponse, Vec<u8>), CoreError> {
    let req: UpdateSettingsRequest = serde_json::from_str(req_json)?;
    let title = Title::parse(&req.title)?;
    let ext = Extension::parse(req.ext.as_deref())?;
    let allowed_editors = AllowedEditors::parse(&req.allowed_editors)?;

    let mut history = HistoryArchive::decode(history_bytes)?;
    history.metadata.title = title;
    history.metadata.ext = ext;
    history.metadata.deadline = req.deadline;
    history.metadata.allowed_editors = allowed_editors;
    if let Some(editable) = req.editable {
        history.metadata.editable = editable;
    }

    let head = history.commits.first().ok_or(CoreError::EmptyHistory)?;
    let head_content = ReverseDelta::decode_keyframe(&head.payload_bytes)?;
    let meta_ref = MetadataRef {
        title: history.metadata.title.as_str(),
        ext: history.metadata.ext.as_str(),
        created_by_id: history.metadata.created_by_id,
        created_by_name: &history.metadata.created_by_name,
        created_at: history.metadata.created_at,
        deadline: history.metadata.deadline,
        allowed_editors: history.metadata.allowed_editors.clone(),
        spoiler: history.metadata.spoiler,
        editable: history.metadata.editable,
    };
    let head_ref = CommitHeader {
        version: head.version,
        hash: head.hash,
        author_id: head.author_id,
        author_name: &head.author_name,
        timestamp: head.timestamp,
        added: head.added,
        removed: head.removed,
        message: head.message.as_str(),
        payload_kind: head.payload_kind,
        payload_bytes: &head.payload_bytes,
    };
    let commit_count =
        u32::try_from(history.commits.len()).map_err(|_| CoreError::LengthOverflow)?;
    let card = Renderer::public_card(
        &meta_ref,
        &head_ref,
        commit_count,
        head_content,
        req.now_unix.unwrap_or(head.timestamp),
    )?;
    let out_bytes = HistoryArchive::encode(&history)?;
    Ok((WasmResponse::Card { card }, out_bytes))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn render_public_card_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<WasmResponse, CoreError> {
    let req: RenderPublicCardRequest = serde_json::from_str(req_json)?;
    let (_, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let head_content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    let commit_count = u32::try_from(commits.len()).map_err(|_| CoreError::LengthOverflow)?;
    let card = Renderer::public_card(&metadata, head, commit_count, head_content, req.now_unix)?;
    Ok(WasmResponse::Card { card })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_diff_impl(
    history_bytes: &[u8],
    draft_bytes: &[u8],
) -> Result<WasmResponse, CoreError> {
    let draft = DraftArchive::decode(draft_bytes)?;
    let (_, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let head_moved = draft.base_hash != head.hash;

    let base_content = if let Some(base_commit) = commits.iter().find(|c| c.hash == draft.base_hash)
    {
        ReverseDelta::reconstruct_version(&commits, base_commit.version)?
    } else {
        ReverseDelta::decode_keyframe(head.payload_bytes)?.to_owned()
    };

    let (added, removed) = ReverseDelta::compute_line_churn(&base_content, draft.content.as_str());
    let diff_text = ReverseDelta::format_unified_diff(&base_content, draft.content.as_str());
    let char_count = diff_text.chars().count();

    Ok(WasmResponse::DiffInspect {
        data: DiffInspectData {
            diff_text,
            char_count,
            inline_ok: char_count <= INLINE_EPHEMERAL_CAP,
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            base_hash: draft.base_hash.to_hex7_string(),
            head_hash: head.hash.to_hex7_string(),
            head_moved,
            added,
            removed,
        },
    })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_advance_view_impl(history_bytes: &[u8]) -> Result<WasmResponse, CoreError> {
    let (_, metadata, head) = HistoryArchive::read_head(history_bytes)?;
    let content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    let (formatted_text, char_count, inline_ok) = Renderer::advance_view(content);
    Ok(WasmResponse::FormattedView {
        data: FormattedViewData {
            formatted_text,
            raw_content: content.to_owned(),
            char_count,
            inline_ok,
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            version: head.version.get(),
            hash: head.hash.to_hex7_string(),
        },
    })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_log_impl(history_bytes: &[u8], req_json: &str) -> Result<WasmResponse, CoreError> {
    let req: InspectLogRequest = serde_json::from_str(req_json)?;
    let (header, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let page_size = req.page_size.unwrap_or(DEFAULT_LOG_PAGE_SIZE);
    let (page, total_pages, entries, formatted_text) =
        Renderer::log_page(&metadata, &commits, req.page, page_size);
    Ok(WasmResponse::LogPage {
        data: LogPageData {
            page,
            total_pages,
            total_commits: header.commit_count,
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            formatted_text,
            entries,
        },
    })
}

type CommitInspectTuple = (
    String,
    Option<Vec<u8>>,
    Option<String>,
    Option<String>,
    Option<String>,
);

fn prepare_revert_payload(
    commits: &[crate::codec::CommitHeader<'_>],
    head: &crate::codec::CommitHeader<'_>,
    target: &crate::codec::CommitHeader<'_>,
    ext: &str,
    author_id_raw: Option<&str>,
    encrypted_anchor: Option<Vec<u8>>,
) -> Result<CommitInspectTuple, CoreError> {
    let snap = ReverseDelta::reconstruct_version(commits, target.version)?;
    let head_text = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    if snap == head_text {
        return Err(CoreError::NoChangesDetected);
    }
    let author_id = match author_id_raw {
        Some(raw) => DiscordId::parse(raw)?,
        None => head.author_id,
    };
    let revert_msg = CommitMessage::revert_for(target.version, target.hash);
    let revert_content = GistContent::from_trusted(snap.clone());
    let draft = DraftFile {
        base_hash: head.hash,
        author_id,
        message: revert_msg.clone(),
        content: revert_content,
        encrypted_anchor,
    };
    let bytes = DraftArchive::encode(&draft)?;
    let d_hash = CommitHash::draft_hex7(&bytes);
    let body = Renderer::format_body(ext, &snap);
    Ok((
        snap,
        Some(bytes),
        Some(d_hash),
        Some(revert_msg.as_str().to_owned()),
        Some(body),
    ))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_commit_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<(WasmResponse, Option<Vec<u8>>), CoreError> {
    let req: InspectCommitRequest = serde_json::from_str(req_json)?;
    let target_version = Version::from_u32(req.version)?;
    let (_, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let target = commits
        .iter()
        .find(|c| c.version == target_version)
        .ok_or(CoreError::VersionNotFound(req.version))?;
    let target_hash = target.hash.to_hex7_string();
    let head_hash = head.hash.to_hex7_string();

    let (formatted_text, draft_bytes, draft_hash, revert_message, rendered_body) = match req.op {
        CommitInspectOp::Summary => {
            let text = format!(
                "### Commit `v{0}` (`{target_hash}`)\n**Author:** <@{2}> `{1}@{2}`\n**Timestamp:** <t:{3}:F>\n**Churn:** `+{4}/-{5}`\n**Message:** {6}",
                target.version.get(),
                target.author_name,
                target.author_id.as_u64(),
                target.timestamp,
                target.added,
                target.removed,
                target.message
            );
            (text, None, None, None, None)
        }
        CommitInspectOp::Snapshot => {
            let snap = ReverseDelta::reconstruct_version(&commits, target.version)?;
            (snap, None, None, None, None)
        }
        CommitInspectOp::DiffPrev => {
            let snap = ReverseDelta::reconstruct_version(&commits, target.version)?;
            let prev = match target.version.prev() {
                Some(prev_v) => ReverseDelta::reconstruct_version(&commits, prev_v)?,
                None => String::new(),
            };
            (
                ReverseDelta::format_unified_diff(&prev, &snap),
                None,
                None,
                None,
                None,
            )
        }
        CommitInspectOp::DiffHead => {
            let snap = ReverseDelta::reconstruct_version(&commits, target.version)?;
            let head_text = ReverseDelta::decode_keyframe(head.payload_bytes)?;
            (
                ReverseDelta::format_unified_diff(&snap, head_text),
                None,
                None,
                None,
                None,
            )
        }
        CommitInspectOp::PrepareRevert => prepare_revert_payload(
            &commits,
            head,
            target,
            metadata.ext,
            req.author_id.as_deref(),
            req.encrypted_anchor,
        )?,
    };

    let char_count = formatted_text.chars().count();
    Ok((
        WasmResponse::CommitInspect {
            data: CommitInspectData {
                version: target.version.get(),
                hash: target_hash,
                author_id: target.author_id.to_string(),
                author_name: target.author_name.to_owned(),
                timestamp: target.timestamp,
                added: target.added,
                removed: target.removed,
                message: target.message.to_owned(),
                title: metadata.title.to_owned(),
                ext: metadata.ext.to_owned(),
                head_version: head.version.get(),
                head_hash,
                formatted_text,
                char_count,
                inline_ok: char_count <= INLINE_EPHEMERAL_CAP,
                draft_hash,
                revert_message,
                rendered_body,
            },
        },
        draft_bytes,
    ))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_blame_impl(history_bytes: &[u8]) -> Result<WasmResponse, CoreError> {
    let (_, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let raw_content = ReverseDelta::decode_keyframe(head.payload_bytes)?;
    let blame_lines = BlameEngine::compute(&commits)?;
    let (formatted_text, char_count, inline_ok) = Renderer::blame_view(&blame_lines);
    Ok(WasmResponse::FormattedView {
        data: FormattedViewData {
            formatted_text,
            raw_content: raw_content.to_owned(),
            char_count,
            inline_ok,
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            version: head.version.get(),
            hash: head.hash.to_hex7_string(),
        },
    })
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn inspect_metadata_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<WasmResponse, CoreError> {
    let req: InspectMetadataRequest = serde_json::from_str(req_json)?;
    let (header, metadata, commits) = HistoryArchive::scan_headers(history_bytes)?;
    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let (top_contributors, extra_contributors) = Renderer::aggregate_contributors(&commits);
    let raw_bytes = history_bytes.len();
    let formatted_text = Renderer::metadata_view(
        &metadata,
        head,
        header.commit_count,
        raw_bytes,
        req.gzip_bytes,
        &top_contributors,
        extra_contributors,
    );

    Ok(WasmResponse::MetadataInspect {
        data: MetadataInspectData {
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            version: head.version.get(),
            hash: head.hash.to_hex7_string(),
            commit_count: header.commit_count,
            raw_bytes,
            gzip_bytes: req.gzip_bytes,
            created_by_id: metadata.created_by_id.to_string(),
            created_by_name: metadata.created_by_name.to_owned(),
            created_at: metadata.created_at,
            updated_by_id: head.author_id.to_string(),
            updated_by_name: head.author_name.to_owned(),
            updated_at: head.timestamp,
            deadline: metadata.deadline,
            allowed_editors: metadata.allowed_editors.to_dtos(),
            top_contributors,
            extra_contributors,
            formatted_text,
        },
    })
}

fn resolve_fork_target(
    history_bytes: &[u8],
    source: &HistoryFile,
    target_version: Option<u32>,
) -> Result<(usize, GistContent, String), CoreError> {
    let (idx, content) = if let Some(raw_ver) = target_version {
        let (_, _, headers) = HistoryArchive::scan_headers(history_bytes)?;
        let target_ver = Version::from_u32(raw_ver)?;
        let idx = source
            .commits
            .iter()
            .position(|c| c.version == target_ver)
            .ok_or(CoreError::VersionNotFound(raw_ver))?;
        let reconstructed = ReverseDelta::reconstruct_version(&headers, target_ver)?;
        (idx, GistContent::parse(&reconstructed)?)
    } else {
        let source_head = source.commits.first().ok_or(CoreError::EmptyHistory)?;
        let head_str = ReverseDelta::decode_keyframe(&source_head.payload_bytes)?;
        (0, GistContent::parse(head_str)?)
    };
    let target_commit = source.commits.get(idx).ok_or(CoreError::EmptyHistory)?;
    Ok((idx, content, target_commit.hash.to_hex7_string()))
}

/// # Errors
///
/// Returns [`CoreError`] if validation or decoding fails.
pub fn fork_gist_impl(
    history_bytes: &[u8],
    req_json: &str,
) -> Result<(WasmResponse, Vec<u8>), CoreError> {
    let req: ForkGistRequest = serde_json::from_str(req_json)?;
    let author_id = DiscordId::parse(&req.author_id)?;
    let mut source = HistoryArchive::decode(history_bytes)?;
    let (target_idx, head_content, target_hash_hex) =
        resolve_fork_target(history_bytes, &source, req.target_version)?;

    let title = match req.title_override.as_deref() {
        Some(raw) if !raw.trim().is_empty() => Title::parse(raw)?,
        _ => source.metadata.title.clone(),
    };
    let ext = source.metadata.ext.clone();
    let spoiler = source.metadata.spoiler;
    let editable = true;
    let allowed_editors = AllowedEditors::from_trusted(Vec::new());

    let commits = match req.depth {
        ForkDepthDto::Full => {
            let mut sliced = source.commits.split_off(target_idx);
            if let Some(new_head) = sliced.first_mut() {
                new_head.payload_kind = PayloadKind::Keyframe;
                new_head.payload_bytes = head_content.as_bytes().to_vec();
            }
            sliced
        }
        ForkDepthDto::Shallow => {
            let source_hash = target_hash_hex;
            let raw_msg = format!(
                "Forked from {} ({source_hash})",
                source.metadata.title.as_str()
            );
            let commit_msg = CommitMessage::parse_or_default(Some(&raw_msg), &title, &ext)?;
            let hash =
                CommitHash::compute(GENESIS_PARENT_HASH, author_id, req.timestamp, &head_content);
            let added = head_content.line_count();
            vec![CommitRecord {
                version: Version::FIRST,
                hash,
                author_id,
                author_name: req.author_name.clone(),
                timestamp: req.timestamp,
                added,
                removed: 0,
                message: commit_msg,
                payload_kind: PayloadKind::Keyframe,
                payload_bytes: head_content.as_bytes().to_vec(),
            }]
        }
    };

    let head = commits.first().ok_or(CoreError::EmptyHistory)?;
    let meta_ref = MetadataRef {
        title: title.as_str(),
        ext: ext.as_str(),
        created_by_id: author_id,
        created_by_name: &req.author_name,
        created_at: req.timestamp,
        deadline: None,
        allowed_editors: allowed_editors.clone(),
        spoiler,
        editable,
    };
    let head_ref = CommitHeader {
        version: head.version,
        hash: head.hash,
        author_id: head.author_id,
        author_name: &head.author_name,
        timestamp: head.timestamp,
        added: head.added,
        removed: head.removed,
        message: head.message.as_str(),
        payload_kind: head.payload_kind,
        payload_bytes: &head.payload_bytes,
    };
    let commit_count = u32::try_from(commits.len()).map_err(|_| CoreError::LengthOverflow)?;
    let card = Renderer::public_card(
        &meta_ref,
        &head_ref,
        commit_count,
        head_content.as_str(),
        req.timestamp,
    )?;

    let history = HistoryFile {
        metadata: Metadata {
            title,
            ext,
            created_by_id: author_id,
            created_by_name: req.author_name,
            created_at: req.timestamp,
            deadline: None,
            allowed_editors,
            spoiler,
            editable,
        },
        commits,
    };
    let out_bytes = HistoryArchive::encode(&history)?;
    Ok((WasmResponse::Card { card }, out_bytes))
}

#[wasm_bindgen]
#[must_use]
pub fn create_gist(req_json: &str) -> Vec<u8> {
    match create_gist_impl(req_json) {
        Ok((resp, bytes)) => pack_output(&resp, Some(&bytes)),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn read_head_for_modal(history_bytes: &[u8]) -> Vec<u8> {
    match read_head_for_modal_impl(history_bytes) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn prepare_draft(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match prepare_draft_impl(history_bytes, req_json) {
        Ok((resp, bytes)) => pack_output(&resp, Some(&bytes)),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn read_draft_for_modal(draft_bytes: &[u8]) -> Vec<u8> {
    match read_draft_for_modal_impl(draft_bytes) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn commit_draft(history_bytes: &[u8], draft_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match commit_draft_impl(history_bytes, draft_bytes, req_json) {
        Ok((resp, bytes)) => pack_output(&resp, bytes.as_deref()),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn update_settings(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match update_settings_impl(history_bytes, req_json) {
        Ok((resp, bytes)) => pack_output(&resp, Some(&bytes)),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn render_public_card(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match render_public_card_impl(history_bytes, req_json) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_diff(history_bytes: &[u8], draft_bytes: &[u8]) -> Vec<u8> {
    match inspect_diff_impl(history_bytes, draft_bytes) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_advance_view(history_bytes: &[u8]) -> Vec<u8> {
    match inspect_advance_view_impl(history_bytes) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_log(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match inspect_log_impl(history_bytes, req_json) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_commit(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match inspect_commit_impl(history_bytes, req_json) {
        Ok((resp, bytes)) => pack_output(&resp, bytes.as_deref()),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_blame(history_bytes: &[u8]) -> Vec<u8> {
    match inspect_blame_impl(history_bytes) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn inspect_metadata(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match inspect_metadata_impl(history_bytes, req_json) {
        Ok(resp) => pack_output(&resp, None),
        Err(err) => pack_output(&error_response(&err), None),
    }
}

#[wasm_bindgen]
#[must_use]
pub fn fork_gist(history_bytes: &[u8], req_json: &str) -> Vec<u8> {
    match fork_gist_impl(history_bytes, req_json) {
        Ok((resp, bytes)) => pack_output(&resp, Some(&bytes)),
        Err(err) => pack_output(&error_response(&err), None),
    }
}
