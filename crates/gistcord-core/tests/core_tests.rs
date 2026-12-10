use std::borrow::Cow;

use gistcord_core::blame::BlameEngine;
use gistcord_core::codec::{DraftArchive, DraftFile, HistoryArchive, PayloadKind};
use gistcord_core::constants::MAX_CONTENT_CHARS;
use gistcord_core::delta::ReverseDelta;
use gistcord_core::domain::{
    CommitHash, CommitMessage, DiscordId, GistContent, Principal, PrincipalKind, Version,
};
use gistcord_core::dto::{
    CommitDraftRequest, CommitInspectOp, CreateGistRequest, InspectCommitRequest,
    InspectLogRequest, InspectMetadataRequest, PrepareDraftRequest, PrincipalDto, PrincipalKindDto,
    RenderPublicCardRequest, UpdateSettingsRequest, WasmResponse,
};
use gistcord_core::error::CoreError;
use gistcord_core::render::Renderer;
use gistcord_core::wasm::{
    commit_draft_impl, create_gist_impl, inspect_advance_view_impl, inspect_blame_impl,
    inspect_commit_impl, inspect_diff_impl, inspect_log_impl, inspect_metadata_impl,
    prepare_draft_impl, read_draft_for_modal_impl, read_head_for_modal_impl,
    render_public_card_impl, update_settings_impl,
};
use proptest::prelude::*;

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

fn make_initial_history(
    title: &str,
    ext: Option<&str>,
    content: &str,
) -> TestResult<(WasmResponse, Vec<u8>)> {
    let req = CreateGistRequest {
        title: title.to_owned(),
        ext: ext.map(ToOwned::to_owned),
        content: content.to_owned(),
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: Some(1_800_000_000),
        allowed_editors: vec![PrincipalDto {
            kind: PrincipalKindDto::User,
            id: "100002".to_owned(),
        }],
        editable: true,
        spoiler: false,
        commit_message: None,
    };
    let json = serde_json::to_string(&req)?;
    Ok(create_gist_impl(&json)?)
}

#[test]
fn line_ending_normalization_and_noop_rejection() -> TestResult {
    let (_, history_bytes) =
        make_initial_history("notes", Some("rs"), "let a = 1;\r\nlet b = 2;\r")?;
    let head_resp = read_head_for_modal_impl(&history_bytes)?;
    let WasmResponse::HeadModal { data } = head_resp else {
        return Err(format!("unexpected response: {head_resp:?}").into());
    };
    assert_eq!(data.content, "let a = 1;\nlet b = 2;\n");
    assert_eq!(data.default_commit_message, "Update notes.rs");

    let noop_req = PrepareDraftRequest {
        base_hash: data.head_hash,
        author_id: "100001".to_owned(),
        message: Some("   ".to_owned()),
        content: "let a = 1;\r\nlet b = 2;\n".to_owned(),
        encrypted_anchor: None,
    };
    let Err(err) = prepare_draft_impl(&history_bytes, &serde_json::to_string(&noop_req)?) else {
        return Err("noop must fail".into());
    };
    assert_eq!(err, CoreError::NoChangesDetected);
    Ok(())
}

#[test]
fn backtick_escaping_cow_fast_path_and_v2_budget_enforcement() -> TestResult {
    let clean = "plain text without fences";
    assert!(matches!(
        Renderer::escape_codeblock_backticks(clean),
        Cow::Borrowed(_)
    ));

    let raw = "before\n```\ninside\n```\nafter";
    let escaped = Renderer::escape_codeblock_backticks(raw);
    assert!(matches!(escaped, Cow::Owned(_)));
    assert!(!escaped.contains("```"));
    assert!(escaped.contains("`\u{200b}``"));

    let md_body = Renderer::format_body("md", raw);
    assert_eq!(md_body, raw);

    let rs_body = Renderer::format_body("rs", raw);
    assert!(rs_body.starts_with("```rs\n"));
    assert!(rs_body.ends_with("\n```"));

    let many_backticks = "```".repeat(1150);
    assert!(many_backticks.chars().count() <= MAX_CONTENT_CHARS);
    let req = CreateGistRequest {
        title: "budget".to_owned(),
        ext: Some("txt".to_owned()),
        content: many_backticks,
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: None,
        allowed_editors: vec![],
        editable: true,
        spoiler: false,
        commit_message: None,
    };
    let Err(err) = create_gist_impl(&serde_json::to_string(&req)?) else {
        return Err("budget exceeded expected".into());
    };
    assert!(matches!(err, CoreError::DisplayBudgetExceeded { .. }));
    Ok(())
}

#[test]
fn stale_base_hash_returns_conflict_preserving_unsaved_content() -> TestResult {
    let (resp, h1) = make_initial_history("doc", Some("txt"), "line1\nline2\n")?;
    let WasmResponse::Card { card: initial_card } = resp else {
        return Err(format!("unexpected: {resp:?}").into());
    };

    let alice_req = PrepareDraftRequest {
        base_hash: initial_card.hash.clone(),
        author_id: "100001".to_owned(),
        message: Some("edit A".to_owned()),
        content: "line1\nline2 A\n".to_owned(),
        encrypted_anchor: None,
    };
    let (alice_resp, alice_bytes) = prepare_draft_impl(&h1, &serde_json::to_string(&alice_req)?)?;
    let WasmResponse::DraftPrepared { data: alice_data } = alice_resp else {
        return Err(format!("unexpected: {alice_resp:?}").into());
    };

    let bob_req = PrepareDraftRequest {
        base_hash: initial_card.hash,
        author_id: "100002".to_owned(),
        message: Some("edit B".to_owned()),
        content: "line1\nline2 B\n".to_owned(),
        encrypted_anchor: None,
    };
    let (bob_resp, bob_bytes) = prepare_draft_impl(&h1, &serde_json::to_string(&bob_req)?)?;
    let WasmResponse::DraftPrepared { data: bob_data } = bob_resp else {
        return Err(format!("unexpected: {bob_resp:?}").into());
    };

    let alice_commit = CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_100,
        expected_draft_hash: alice_data.draft_hash,
    };
    let (c_resp, h2_opt) =
        commit_draft_impl(&h1, &alice_bytes, &serde_json::to_string(&alice_commit)?)?;
    let h2 = h2_opt.ok_or("expected new history bytes")?;
    let WasmResponse::Card { card: v2_card } = c_resp else {
        return Err(format!("unexpected: {c_resp:?}").into());
    };
    assert_eq!(v2_card.version, 2);

    let bob_commit = CommitDraftRequest {
        author_id: "100002".to_owned(),
        author_name: "bob".to_owned(),
        timestamp: 1_700_000_200,
        expected_draft_hash: bob_data.draft_hash,
    };
    let (conflict_resp, h3_opt) =
        commit_draft_impl(&h2, &bob_bytes, &serde_json::to_string(&bob_commit)?)?;
    assert!(h3_opt.is_none());
    let WasmResponse::StaleConflict {
        head_version,
        head_hash,
        head_author_name,
        unsaved_content,
        unsaved_message,
        ..
    } = conflict_resp
    else {
        return Err(format!("expected StaleConflict, got {conflict_resp:?}").into());
    };
    assert_eq!(head_version, 2);
    assert_eq!(head_hash, v2_card.hash);
    assert_eq!(head_author_name, "alice");
    assert_eq!(unsaved_content, "line1\nline2 B\n");
    assert_eq!(unsaved_message, "edit B");
    Ok(())
}

#[test]
fn contributor_aggregation_tracks_latest_username_and_overflow() -> TestResult {
    let (_, mut history_bytes) = make_initial_history("stats", Some("txt"), "init\n")?;
    let mut history = HistoryArchive::decode(&history_bytes)?;

    for i in 1u64..=18 {
        let content = GistContent::parse(&format!("init\nline from user {i}\n"))?;
        let name = if i == 1 {
            "user_one_old".to_owned()
        } else {
            format!("user_{i}")
        };
        ReverseDelta::push_head(
            &mut history,
            DiscordId::from_u64(200_000 + i),
            name,
            1_700_000_000 + i.cast_signed(),
            CommitMessage::parse_strict(&format!("commit {i}"))?,
            content,
        )?;
    }
    ReverseDelta::push_head(
        &mut history,
        DiscordId::from_u64(200_001),
        "user_one_renamed".to_owned(),
        1_700_001_000,
        CommitMessage::parse_strict("renamed commit")?,
        GistContent::parse("init\nline from user 1\nextra1\nextra2\nextra3\n")?,
    )?;

    history_bytes = HistoryArchive::encode(&history)?;
    let meta_req = InspectMetadataRequest { gzip_bytes: 512 };
    let resp = inspect_metadata_impl(&history_bytes, &serde_json::to_string(&meta_req)?)?;
    let WasmResponse::MetadataInspect { data } = resp else {
        return Err(format!("unexpected: {resp:?}").into());
    };
    assert_eq!(data.top_contributors.len(), 15);
    assert_eq!(data.extra_contributors, 4);
    let u1 = data
        .top_contributors
        .iter()
        .find(|c| c.author_id == "200001")
        .ok_or("user 1 in top contributors")?;
    assert_eq!(u1.author_name, "user_one_renamed");
    assert_eq!(u1.commits, 2);
    assert!(data.formatted_text.contains("+4 more contributors"));
    Ok(())
}

fn prepare_and_commit_v2() -> TestResult<Vec<u8>> {
    let (resp, h1) = make_initial_history("config", Some("json"), "{\n  \"a\": 1\n}\n")?;
    let WasmResponse::Card { card } = resp else {
        return Err(format!("unexpected: {resp:?}").into());
    };

    let d1_req = PrepareDraftRequest {
        base_hash: card.hash,
        author_id: "100002".to_owned(),
        message: None,
        content: "{\n  \"a\": 2,\n  \"b\": 3\n}\n".to_owned(),
        encrypted_anchor: None,
    };
    let (d1_resp, d1_bytes) = prepare_draft_impl(&h1, &serde_json::to_string(&d1_req)?)?;
    let WasmResponse::DraftPrepared { data: d1_data } = d1_resp else {
        return Err(format!("unexpected: {d1_resp:?}").into());
    };
    assert_eq!(d1_data.commit_message, "Update config.json");

    let modal_draft = read_draft_for_modal_impl(&d1_bytes)?;
    assert!(matches!(modal_draft, WasmResponse::DraftModal { .. }));

    let diff_resp = inspect_diff_impl(&h1, &d1_bytes)?;
    let WasmResponse::DiffInspect { data: diff_data } = diff_resp else {
        return Err(format!("unexpected: {diff_resp:?}").into());
    };
    assert!(
        diff_data.diff_text.contains("-\"a\": 1") || diff_data.diff_text.contains("-  \"a\": 1")
    );
    assert!(diff_data.inline_ok);

    let c1_req = CommitDraftRequest {
        author_id: "100002".to_owned(),
        author_name: "bob".to_owned(),
        timestamp: 1_700_000_500,
        expected_draft_hash: d1_data.draft_hash,
    };
    let (_, h2_opt) = commit_draft_impl(&h1, &d1_bytes, &serde_json::to_string(&c1_req)?)?;
    Ok(h2_opt.ok_or("expected v2 history bytes")?)
}

#[test]
fn log_commit_inspect_revert_and_settings_flow() -> TestResult {
    let h2 = prepare_and_commit_v2()?;

    let log_resp = inspect_log_impl(
        &h2,
        &serde_json::to_string(&InspectLogRequest {
            page: 0,
            page_size: Some(10),
        })?,
    )?;
    let WasmResponse::LogPage { data: log_data } = log_resp else {
        return Err(format!("unexpected: {log_resp:?}").into());
    };
    assert_eq!(log_data.total_commits, 2);
    assert_eq!(log_data.entries.len(), 2);
    assert_eq!(log_data.entries.first().map(|e| e.version), Some(2));
    assert_eq!(log_data.entries.get(1).map(|e| e.version), Some(1));

    let (revert_resp, revert_draft_opt) = inspect_commit_impl(
        &h2,
        &serde_json::to_string(&InspectCommitRequest {
            version: 1,
            op: CommitInspectOp::PrepareRevert,
            author_id: Some("100001".to_owned()),
            encrypted_anchor: None,
        })?,
    )?;
    let revert_draft = revert_draft_opt.ok_or("revert draft bytes")?;
    let WasmResponse::CommitInspect { data: rev_data } = revert_resp else {
        return Err(format!("unexpected: {revert_resp:?}").into());
    };
    assert!(
        rev_data
            .revert_message
            .as_deref()
            .unwrap_or("")
            .starts_with("Revert to v1 (")
    );
    let revert_hash = rev_data.draft_hash.ok_or("revert draft hash")?;

    let c2_req = CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_900,
        expected_draft_hash: revert_hash,
    };
    let (c2_resp, h3_opt) =
        commit_draft_impl(&h2, &revert_draft, &serde_json::to_string(&c2_req)?)?;
    let h3 = h3_opt.ok_or("expected v3 history bytes")?;
    let WasmResponse::Card { card: v3_card } = c2_resp else {
        return Err(format!("unexpected: {c2_resp:?}").into());
    };
    assert_eq!(v3_card.version, 3);

    assert!(matches!(
        inspect_advance_view_impl(&h3)?,
        WasmResponse::FormattedView { .. }
    ));
    assert!(matches!(
        inspect_blame_impl(&h3)?,
        WasmResponse::FormattedView { .. }
    ));

    let set_req = UpdateSettingsRequest {
        title: "renamed".to_owned(),
        ext: Some("md".to_owned()),
        deadline: None,
        allowed_editors: vec![PrincipalDto {
            kind: PrincipalKindDto::Role,
            id: "999999".to_owned(),
        }],
        now_unix: Some(1_700_000_030),
        editable: None,
    };
    let (set_resp, h4) = update_settings_impl(&h3, &serde_json::to_string(&set_req)?)?;
    let WasmResponse::Card { card: set_card } = set_resp else {
        return Err(format!("unexpected: {set_resp:?}").into());
    };
    assert_eq!(set_card.title, "renamed");
    assert_eq!(set_card.ext, "md");
    assert_eq!(set_card.deadline, None);
    assert_eq!(set_card.allowed_editors.len(), 1);
    assert_eq!(
        set_card.allowed_editors.first().map(|e| e.kind),
        Some(PrincipalKindDto::Role)
    );

    let (_, meta, _) = HistoryArchive::read_head(&h4)?;
    assert_eq!(
        meta.allowed_editors.as_slice(),
        &[Principal {
            kind: PrincipalKind::Role,
            id: DiscordId::from_u64(999_999)
        }]
    );
    Ok(())
}

#[test]
fn checkpoint_boundary_reconstruction_and_blame_across_70_commits() -> TestResult {
    let mut snapshots = Vec::new();
    let initial = "alpha\nbeta\ngamma\n".to_owned();
    let (_, h1) = make_initial_history("checkpoint", Some("txt"), &initial)?;
    let mut history = HistoryArchive::decode(&h1)?;
    snapshots.push(initial);

    for v in 2u32..=70 {
        let mut lines: Vec<String> = snapshots
            .last()
            .ok_or("missing snapshot")?
            .lines()
            .map(ToOwned::to_owned)
            .collect();
        if v % 5 == 0 && lines.len() > 2 {
            lines.remove(1);
        } else {
            lines.push(format!("added_in_v{v}"));
        }
        let next = format!("{}\n", lines.join("\n"));
        ReverseDelta::push_head(
            &mut history,
            DiscordId::from_u64(1000 + u64::from(v)),
            format!("author_{v}"),
            1_700_000_000 + i64::from(v),
            CommitMessage::parse_strict(&format!("commit v{v}"))?,
            GistContent::parse(&next)?,
        )?;
        snapshots.push(next);
    }

    let bytes = HistoryArchive::encode(&history)?;
    let (header, _, commits) = HistoryArchive::scan_headers(&bytes)?;
    assert_eq!(header.commit_count, 70);
    assert_eq!(
        commits.first().map(|c| c.payload_kind),
        Some(PayloadKind::Keyframe)
    );
    let v64 = commits
        .iter()
        .find(|c| c.version.get() == 64)
        .ok_or("missing v64")?;
    assert_eq!(v64.payload_kind, PayloadKind::Keyframe);
    let v32 = commits
        .iter()
        .find(|c| c.version.get() == 32)
        .ok_or("missing v32")?;
    assert_eq!(v32.payload_kind, PayloadKind::Keyframe);
    let v33 = commits
        .iter()
        .find(|c| c.version.get() == 33)
        .ok_or("missing v33")?;
    assert_eq!(v33.payload_kind, PayloadKind::ReverseDelta);

    for (idx, expected) in snapshots.iter().enumerate() {
        let version = Version::from_u32(u32::try_from(idx + 1)?)?;
        let reconstructed = ReverseDelta::reconstruct_version(&commits, version)?;
        assert_eq!(
            &reconstructed,
            expected,
            "mismatch at version {}",
            version.get()
        );
    }

    let blame = BlameEngine::compute(&commits)?;
    let first_blame = blame.first().ok_or("missing first blame line")?;
    assert_eq!(first_blame.text, "alpha");
    assert_eq!(first_blame.version.get(), 1);
    for line in &blame {
        if let Some(rest) = line.text.strip_prefix("added_in_v") {
            let expected_v: u32 = rest.parse()?;
            assert_eq!(line.version.get(), expected_v);
        }
    }
    Ok(())
}

proptest! {
    #[test]
    fn prop_reverse_delta_roundtrip(
        parent in prop::collection::vec("[a-z0-9 ]{0,20}", 0..25),
        child in prop::collection::vec("[a-z0-9 ]{0,20}", 0..25),
        trailing_p in any::<bool>(),
        trailing_c in any::<bool>(),
    ) {
        let mut p_str = parent.join("\n");
        if trailing_p && !p_str.is_empty() {
            p_str.push('\n');
        }
        let mut c_str = child.join("\n");
        if trailing_c && !c_str.is_empty() {
            c_str.push('\n');
        }
        let delta = ReverseDelta::encode(&c_str, &p_str)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let restored = ReverseDelta::apply(&c_str, &delta)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(restored, p_str);
    }

    #[test]
    fn prop_draft_binary_roundtrip(
        base_hash in any::<[u8; 4]>(),
        author_id in any::<u64>(),
        message in "[a-zA-Z0-9 _.-]{0,60}",
        content in "[a-zA-Z0-9 \n]{0,200}",
        anchor in prop::option::of(prop::collection::vec(any::<u8>(), 0..256)),
    ) {
        let draft = DraftFile {
            base_hash: CommitHash::from_bytes(base_hash),
            author_id: DiscordId::from_u64(author_id),
            message: CommitMessage::parse_strict(&message)
                .map_err(|e| TestCaseError::fail(e.to_string()))?,
            content: GistContent::parse(&content)
                .map_err(|e| TestCaseError::fail(e.to_string()))?,
            encrypted_anchor: anchor,
        };
        let encoded = DraftArchive::encode(&draft)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let decoded = DraftArchive::decode(&encoded)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(decoded, draft);
    }

    #[test]
    fn prop_history_multi_commit_roundtrip_and_blame(
        edits in prop::collection::vec(prop::collection::vec("[a-z]{1,8}", 1..10), 2..40)
    ) {
        let first_lines = edits.first().ok_or_else(|| TestCaseError::fail("empty edits"))?;
        let first = format!("{}\n", first_lines.join("\n"));
        let (_, h1) = make_initial_history("prop", Some("txt"), &first)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let mut history = HistoryArchive::decode(&h1)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let mut expected_snaps = vec![first];

        for (i, lines) in edits.iter().skip(1).enumerate() {
            let next = format!("{}\n", lines.join("\n"));
            if expected_snaps.last().is_some_and(|last| next == *last) {
                continue;
            }
            let offset = i64::try_from(i).map_err(|e| TestCaseError::fail(e.to_string()))?;
            ReverseDelta::push_head(
                &mut history,
                DiscordId::from_u64(5000 + i as u64),
                format!("u{i}"),
                1_700_000_000 + offset,
                CommitMessage::parse_strict(&format!("m{i}"))
                    .map_err(|e| TestCaseError::fail(e.to_string()))?,
                GistContent::parse(&next)
                    .map_err(|e| TestCaseError::fail(e.to_string()))?,
            ).map_err(|e| TestCaseError::fail(e.to_string()))?;
            expected_snaps.push(next);
        }

        let bytes = HistoryArchive::encode(&history)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let decoded = HistoryArchive::decode(&bytes)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(decoded, history);

        let (_, _, headers) = HistoryArchive::scan_headers(&bytes)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        for (idx, snap) in expected_snaps.iter().enumerate() {
            let version_num = u32::try_from(idx + 1)
                .map_err(|e| TestCaseError::fail(e.to_string()))?;
            let v = Version::from_u32(version_num)
                .map_err(|e| TestCaseError::fail(e.to_string()))?;
            let got = ReverseDelta::reconstruct_version(&headers, v)
                .map_err(|e| TestCaseError::fail(e.to_string()))?;
            prop_assert_eq!(&got, snap);
        }

        let blame = BlameEngine::compute(&headers)
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        let last_snap = expected_snaps
            .last()
            .ok_or_else(|| TestCaseError::fail("missing last snapshot"))?;
        let head_lines: Vec<&str> = last_snap.lines().collect();
        let max_ver = u32::try_from(expected_snaps.len())
            .map_err(|e| TestCaseError::fail(e.to_string()))?;
        prop_assert_eq!(blame.len(), head_lines.len());
        for (b, expected_line) in blame.iter().zip(head_lines.iter()) {
            prop_assert_eq!(b.text, *expected_line);
            prop_assert!(b.version.get() >= 1 && b.version.get() <= max_ver);
            let c = headers
                .iter()
                .find(|h| h.version == b.version)
                .ok_or_else(|| TestCaseError::fail("missing blamed commit header"))?;
            prop_assert_eq!(b.hash, c.hash);
        }
    }
}

#[test]
fn draft_v2_anchor_roundtrip_and_bounds_validation() -> TestResult {
    let (_, h1) = make_initial_history("anchor", Some("txt"), "v1\n")?;
    let head_resp = read_head_for_modal_impl(&h1)?;
    let WasmResponse::HeadModal { data: head } = head_resp else {
        return Err("expected HeadModal".into());
    };

    let anchor_bytes = vec![0xABu8; 48];
    let req = PrepareDraftRequest {
        base_hash: head.head_hash,
        author_id: "100001".to_owned(),
        message: Some("with anchor".to_owned()),
        content: "v2\n".to_owned(),
        encrypted_anchor: Some(anchor_bytes.clone()),
    };
    let (prep_resp, draft_bytes) = prepare_draft_impl(&h1, &serde_json::to_string(&req)?)?;
    assert!(matches!(prep_resp, WasmResponse::DraftPrepared { .. }));

    let modal_resp = read_draft_for_modal_impl(&draft_bytes)?;
    let WasmResponse::DraftModal { data: modal } = modal_resp else {
        return Err("expected DraftModal".into());
    };
    assert_eq!(modal.encrypted_anchor, Some(anchor_bytes));

    let truncated = draft_bytes
        .get(..draft_bytes.len().saturating_sub(5))
        .ok_or("slice")?;
    assert_eq!(
        DraftArchive::decode(truncated),
        Err(CoreError::UnexpectedEof)
    );

    let oversized_draft = DraftFile {
        base_hash: CommitHash::from_bytes([1, 2, 3, 4]),
        author_id: DiscordId::from_u64(100_001),
        message: CommitMessage::parse_strict("oversized")?,
        content: GistContent::parse("hello")?,
        encrypted_anchor: Some(vec![0u8; 1025]),
    };
    assert!(matches!(
        DraftArchive::encode(&oversized_draft),
        Err(CoreError::AnchorTooLarge {
            max: 1024,
            actual: 1025
        })
    ));

    let mut bad_flags = draft_bytes;
    if let Some(flag_byte) = bad_flags.get_mut(5) {
        *flag_byte = 0b0000_0010;
    }
    assert_eq!(
        DraftArchive::decode(&bad_flags),
        Err(CoreError::InvalidDraftFlags(2))
    );
    Ok(())
}

#[test]
fn compact_public_card_header_and_metadata() -> Result<(), Box<dyn std::error::Error>> {
    let create_no_deadline = CreateGistRequest {
        title: "Deploy Checklist".to_owned(),
        ext: Some("txt".to_owned()),
        content: "step 1\nstep 2".to_owned(),
        author_id: "111222333".to_owned(),
        author_name: "_alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: None,
        allowed_editors: Vec::new(),
        editable: true,
        spoiler: false,
        commit_message: None,
    };
    let (resp1, hist1) = create_gist_impl(&serde_json::to_string(&create_no_deadline)?)?;
    let WasmResponse::Card { card: card1 } = resp1 else {
        return Err(format!("unexpected: {resp1:?}").into());
    };
    assert!(!card1.is_read_only);
    assert_eq!(
        card1.header_text,
        format!(
            "**Deploy Checklist** (`txt`)\n-# <@111222333>: Create Deploy Checklist.txt\n-# **v1** · `{}`",
            card1.hash
        )
    );
    assert!(!card1.header_text.starts_with("# "));
    assert!(!card1.header_text.contains("Created by"));
    assert!(!card1.header_text.contains("Last Updated"));
    assert!(!card1.header_text.contains(":F>"));

    let meta_resp = inspect_metadata_impl(&hist1, r#"{"gzipBytes":100}"#)?;
    let WasmResponse::MetadataInspect { data: meta } = meta_resp else {
        return Err(format!("unexpected: {meta_resp:?}").into());
    };
    assert!(
        meta.formatted_text
            .contains("**Created:** <@111222333> `_alice@111222333` at <t:1700000000:F>")
    );
    assert!(
        meta.formatted_text
            .contains("**Last Updated:** <@111222333> `_alice@111222333` at <t:1700000000:F>")
    );
    assert!(meta.formatted_text.contains("**Top Contributors:**"));
    Ok(())
}

#[test]
fn lazy_read_only_flip_and_deadline_unlock() -> Result<(), Box<dyn std::error::Error>> {
    let create_with_deadline = CreateGistRequest {
        title: "Timed Note".to_owned(),
        ext: Some("md".to_owned()),
        content: "hello".to_owned(),
        author_id: "111222333".to_owned(),
        author_name: "_alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: Some(1_700_003_600),
        allowed_editors: Vec::new(),
        editable: true,
        spoiler: false,
        commit_message: None,
    };
    let (resp2, hist2) = create_gist_impl(&serde_json::to_string(&create_with_deadline)?)?;
    let WasmResponse::Card { card: active_card } = resp2 else {
        return Err(format!("unexpected: {resp2:?}").into());
    };
    assert!(!active_card.is_read_only);
    assert!(
        active_card
            .header_text
            .ends_with(" · Locks <t:1700003600:R>")
    );

    let lazy_resp = render_public_card_impl(
        &hist2,
        &serde_json::to_string(&RenderPublicCardRequest {
            now_unix: 1_700_003_601,
        })?,
    )?;
    let WasmResponse::Card {
        card: read_only_card,
    } = lazy_resp
    else {
        return Err(format!("unexpected: {lazy_resp:?}").into());
    };
    assert!(read_only_card.is_read_only);
    assert_eq!(read_only_card.version, 1);
    assert_eq!(read_only_card.commit_count, 1);
    assert!(read_only_card.header_text.ends_with(" · Read-only"));

    let unlock_req = UpdateSettingsRequest {
        title: "Timed Note".to_owned(),
        ext: Some("md".to_owned()),
        deadline: Some(1_700_007_200),
        allowed_editors: Vec::new(),
        now_unix: Some(1_700_003_605),
        editable: None,
    };
    let (unlock_resp, hist3) = update_settings_impl(&hist2, &serde_json::to_string(&unlock_req)?)?;
    let WasmResponse::Card {
        card: unlocked_card,
    } = unlock_resp
    else {
        return Err(format!("unexpected: {unlock_resp:?}").into());
    };
    assert!(!unlocked_card.is_read_only);
    assert!(
        unlocked_card
            .header_text
            .ends_with(" · Locks <t:1700007200:R>")
    );

    let _ = hist3;
    Ok(())
}

#[test]
fn spoiler_and_editable_policy_flags_and_immutability() -> TestResult {
    let create_req = CreateGistRequest {
        title: "Secret".to_owned(),
        ext: Some("md".to_owned()),
        content: "Hidden body".to_owned(),
        author_id: "100".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: None,
        allowed_editors: Vec::new(),
        editable: false,
        spoiler: true,
        commit_message: Some("custom init".to_owned()),
    };
    let (create_resp, hist1) = create_gist_impl(&serde_json::to_string(&create_req)?)?;
    let WasmResponse::Card { card } = create_resp else {
        return Err(format!("unexpected: {create_resp:?}").into());
    };
    assert!(card.spoiler);
    assert!(!card.editable);
    assert!(card.is_read_only);
    assert!(card.body_text.contains("||"));
    assert!(!card.body_text.contains("Hidden body"));
    assert!(card.header_text.contains("custom init"));

    let WasmResponse::HeadModal { data: head } = read_head_for_modal_impl(&hist1)? else {
        return Err("expected HeadModal".into());
    };
    assert!(head.spoiler);
    assert!(!head.editable);
    assert_eq!(head.content, "Hidden body");

    let unlock_req = UpdateSettingsRequest {
        title: "Secret".to_owned(),
        ext: Some("md".to_owned()),
        deadline: None,
        allowed_editors: Vec::new(),
        now_unix: Some(1_700_000_010),
        editable: Some(true),
    };
    let (unlock_resp, hist2) = update_settings_impl(&hist1, &serde_json::to_string(&unlock_req)?)?;
    let WasmResponse::Card { card: unlocked } = unlock_resp else {
        return Err(format!("unexpected: {unlock_resp:?}").into());
    };
    assert!(unlocked.editable);
    assert!(!unlocked.is_read_only);
    assert!(unlocked.spoiler);

    let draft_req = PrepareDraftRequest {
        base_hash: head.head_hash,
        author_id: "100".to_owned(),
        message: Some("v2".to_owned()),
        content: "Updated secret".to_owned(),
        encrypted_anchor: None,
    };
    let (draft_resp, draft_bytes) =
        prepare_draft_impl(&hist2, &serde_json::to_string(&draft_req)?)?;
    let WasmResponse::DraftPrepared { data: draft_data } = draft_resp else {
        return Err("expected DraftPrepared".into());
    };
    let commit_req = CommitDraftRequest {
        author_id: "100".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_020,
        expected_draft_hash: draft_data.draft_hash,
    };
    let (commit_resp, maybe_hist3) =
        commit_draft_impl(&hist2, &draft_bytes, &serde_json::to_string(&commit_req)?)?;
    let WasmResponse::Card { card: committed } = commit_resp else {
        return Err(format!("unexpected: {commit_resp:?}").into());
    };
    assert!(maybe_hist3.is_some());
    assert!(committed.spoiler);
    assert!(committed.editable);
    assert!(!committed.body_text.contains("Updated secret"));
    Ok(())
}

fn build_two_version_history() -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let create_req = CreateGistRequest {
        title: "Original".to_owned(),
        ext: Some("rs".to_owned()),
        content: "fn main() { println!(\"v1\"); }".to_owned(),
        author_id: "100".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_000,
        deadline: Some(1_700_000_500),
        allowed_editors: vec![PrincipalDto {
            kind: PrincipalKindDto::User,
            id: "200".to_owned(),
        }],
        editable: false,
        spoiler: true,
        commit_message: None,
    };
    let (_, hist1) = create_gist_impl(&serde_json::to_string(&create_req)?)?;
    let WasmResponse::HeadModal { data: head } = read_head_for_modal_impl(&hist1)? else {
        return Err("expected HeadModal".into());
    };
    let draft_req = PrepareDraftRequest {
        base_hash: head.head_hash,
        author_id: "100".to_owned(),
        message: Some("bump to v2".to_owned()),
        content: "fn main() { println!(\"v2\"); }".to_owned(),
        encrypted_anchor: None,
    };
    let (draft_resp, draft_bytes) =
        prepare_draft_impl(&hist1, &serde_json::to_string(&draft_req)?)?;
    let WasmResponse::DraftPrepared { data: draft_data } = draft_resp else {
        return Err("expected DraftPrepared".into());
    };
    let commit_req = CommitDraftRequest {
        author_id: "100".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_100,
        expected_draft_hash: draft_data.draft_hash,
    };
    let (_, maybe_hist2) =
        commit_draft_impl(&hist1, &draft_bytes, &serde_json::to_string(&commit_req)?)?;
    maybe_hist2.ok_or_else(|| "missing hist2".into())
}

#[test]
fn fork_gist_full_and_shallow() -> TestResult {
    use gistcord_core::dto::{ForkDepthDto, ForkGistRequest};
    use gistcord_core::wasm::fork_gist_impl;

    let hist2 = build_two_version_history()?;

    let full_req = ForkGistRequest {
        author_id: "300".to_owned(),
        author_name: "bob".to_owned(),
        depth: ForkDepthDto::Full,
        timestamp: 1_700_000_200,
        title_override: None,
        target_version: None,
    };
    let (full_resp, full_bytes) = fork_gist_impl(&hist2, &serde_json::to_string(&full_req)?)?;
    let WasmResponse::Card { card: full_card } = full_resp else {
        return Err("expected card".into());
    };
    assert_eq!(full_card.commit_count, 2);
    assert_eq!(full_card.version, 2);
    assert!(full_card.spoiler);
    assert!(full_card.editable);
    assert!(!full_card.is_read_only);
    let WasmResponse::HeadModal { data: full_head } = read_head_for_modal_impl(&full_bytes)? else {
        return Err("expected full head".into());
    };
    assert_eq!(full_head.created_by_id, "300");
    assert_eq!(full_head.allowed_editors.len(), 0);
    assert!(full_head.deadline.is_none());

    let shallow_req = ForkGistRequest {
        author_id: "300".to_owned(),
        author_name: "bob".to_owned(),
        depth: ForkDepthDto::Shallow,
        timestamp: 1_700_000_200,
        title_override: None,
        target_version: None,
    };
    let (shallow_resp, shallow_bytes) =
        fork_gist_impl(&hist2, &serde_json::to_string(&shallow_req)?)?;
    let WasmResponse::Card { card: shallow_card } = shallow_resp else {
        return Err("expected card".into());
    };
    assert_eq!(shallow_card.commit_count, 1);
    assert_eq!(shallow_card.version, 1);
    assert!(shallow_card.spoiler);
    assert!(shallow_card.editable);
    let WasmResponse::HeadModal { data: shallow_head } = read_head_for_modal_impl(&shallow_bytes)?
    else {
        return Err("expected shallow head".into());
    };
    assert_eq!(shallow_head.content, "fn main() { println!(\"v2\"); }");
    assert_eq!(shallow_head.created_by_id, "300");

    let historical_req = ForkGistRequest {
        author_id: "300".to_owned(),
        author_name: "bob".to_owned(),
        depth: ForkDepthDto::Full,
        timestamp: 1_700_000_250,
        title_override: None,
        target_version: Some(1),
    };
    let (hist_resp, hist_bytes) = fork_gist_impl(&hist2, &serde_json::to_string(&historical_req)?)?;
    let WasmResponse::Card { card: hist_card } = hist_resp else {
        return Err("expected card".into());
    };
    assert_eq!(hist_card.commit_count, 1);
    assert_eq!(hist_card.version, 1);
    assert!(hist_card.spoiler);
    let WasmResponse::HeadModal { data: hist_head } = read_head_for_modal_impl(&hist_bytes)? else {
        return Err("expected hist head".into());
    };
    assert_eq!(hist_head.content, "fn main() { println!(\"v1\"); }");
    assert_eq!(hist_head.created_by_id, "300");
    Ok(())
}
