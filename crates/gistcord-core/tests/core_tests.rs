use gistcord_core::blame::BlameEngine;
use gistcord_core::codec::{DraftArchive, DraftFile, HistoryArchive, PayloadKind};
use gistcord_core::constants::MAX_CONTENT_CHARS;
use gistcord_core::delta::ReverseDelta;
use gistcord_core::domain::{
    CommitHash, CommitMessage, DiscordId, GistContent, Principal, PrincipalKind, Version,
};
use gistcord_core::dto::{
    CommitDraftRequest, CommitInspectOp, CreateGistRequest, InspectCommitRequest,
    InspectLogRequest, InspectMetadataRequest, PrepareDraftRequest, PrincipalDto,
    PrincipalKindDto, UpdateSettingsRequest, WasmResponse,
};
use gistcord_core::error::CoreError;
use gistcord_core::render::Renderer;
use gistcord_core::wasm::{
    commit_draft_impl, create_gist_impl, inspect_advance_view_impl, inspect_blame_impl,
    inspect_commit_impl, inspect_diff_impl, inspect_log_impl, inspect_metadata_impl,
    prepare_draft_impl, read_draft_for_modal_impl, read_head_for_modal_impl, update_settings_impl,
};
use proptest::prelude::*;
use std::borrow::Cow;

fn make_initial_history(title: &str, ext: Option<&str>, content: &str) -> (WasmResponse, Vec<u8>) {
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
    };
    let json = serde_json::to_string(&req).expect("serialize create");
    create_gist_impl(&json).expect("create gist")
}

#[test]
fn line_ending_normalization_and_noop_rejection() {
    let (_, history_bytes) = make_initial_history("notes", Some("rs"), "let a = 1;\r\nlet b = 2;\r");
    let head_resp = read_head_for_modal_impl(&history_bytes).expect("read head");
    let head_hash = match head_resp {
        WasmResponse::HeadModal { data } => {
            assert_eq!(data.content, "let a = 1;\nlet b = 2;\n");
            assert_eq!(data.default_commit_message, "Update notes.rs");
            data.head_hash
        }
        other => panic!("unexpected response: {other:?}"),
    };

    let noop_req = PrepareDraftRequest {
        base_hash: head_hash,
        author_id: "100001".to_owned(),
        message: Some("   ".to_owned()),
        content: "let a = 1;\r\nlet b = 2;\n".to_owned(),
    };
    let err = prepare_draft_impl(&history_bytes, &serde_json::to_string(&noop_req).unwrap())
        .expect_err("noop must fail");
    assert_eq!(err, CoreError::NoChangesDetected);
}

#[test]
fn backtick_escaping_cow_fast_path_and_v2_budget_enforcement() {
    let clean = "plain text without fences";
    assert!(matches!(Renderer::escape_codeblock_backticks(clean), Cow::Borrowed(_)));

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
    };
    let err = create_gist_impl(&serde_json::to_string(&req).unwrap()).expect_err("budget exceeded");
    assert!(matches!(err, CoreError::DisplayBudgetExceeded { .. }));
}

#[test]
fn stale_base_hash_returns_conflict_preserving_unsaved_content() {
    let (resp, h1) = make_initial_history("doc", Some("txt"), "line1\nline2\n");
    let h1_hash = match resp {
        WasmResponse::Card { card } => card.hash,
        other => panic!("unexpected: {other:?}"),
    };

    let draft_a_req = PrepareDraftRequest {
        base_hash: h1_hash.clone(),
        author_id: "100001".to_owned(),
        message: Some("edit A".to_owned()),
        content: "line1\nline2 A\n".to_owned(),
    };
    let (draft_a_resp, draft_a_bytes) =
        prepare_draft_impl(&h1, &serde_json::to_string(&draft_a_req).unwrap()).unwrap();
    let draft_a_hash = match draft_a_resp {
        WasmResponse::DraftPrepared { data } => data.draft_hash,
        other => panic!("unexpected: {other:?}"),
    };

    let draft_b_req = PrepareDraftRequest {
        base_hash: h1_hash,
        author_id: "100002".to_owned(),
        message: Some("edit B".to_owned()),
        content: "line1\nline2 B\n".to_owned(),
    };
    let (draft_b_resp, draft_b_bytes) =
        prepare_draft_impl(&h1, &serde_json::to_string(&draft_b_req).unwrap()).unwrap();
    let draft_b_hash = match draft_b_resp {
        WasmResponse::DraftPrepared { data } => data.draft_hash,
        other => panic!("unexpected: {other:?}"),
    };

    let commit_a_req = CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_100,
        expected_draft_hash: draft_a_hash,
    };
    let (c_resp, h2_opt) =
        commit_draft_impl(&h1, &draft_a_bytes, &serde_json::to_string(&commit_a_req).unwrap())
            .unwrap();
    let h2 = h2_opt.expect("new history bytes");
    let v2_hash = match c_resp {
        WasmResponse::Card { card } => {
            assert_eq!(card.version, 2);
            card.hash
        }
        other => panic!("unexpected: {other:?}"),
    };

    let commit_b_req = CommitDraftRequest {
        author_id: "100002".to_owned(),
        author_name: "bob".to_owned(),
        timestamp: 1_700_000_200,
        expected_draft_hash: draft_b_hash,
    };
    let (conflict_resp, h3_opt) =
        commit_draft_impl(&h2, &draft_b_bytes, &serde_json::to_string(&commit_b_req).unwrap())
            .unwrap();
    assert!(h3_opt.is_none());
    match conflict_resp {
        WasmResponse::StaleConflict {
            head_version,
            head_hash,
            head_author_name,
            unsaved_content,
            unsaved_message,
            ..
        } => {
            assert_eq!(head_version, 2);
            assert_eq!(head_hash, v2_hash);
            assert_eq!(head_author_name, "alice");
            assert_eq!(unsaved_content, "line1\nline2 B\n");
            assert_eq!(unsaved_message, "edit B");
        }
        other => panic!("expected StaleConflict, got {other:?}"),
    }
}

#[test]
fn contributor_aggregation_tracks_latest_username_and_overflow() {
    let (_, mut history_bytes) = make_initial_history("stats", Some("txt"), "init\n");
    let mut history = HistoryArchive::decode(&history_bytes).unwrap();

    for i in 1u64..=18 {
        let content = GistContent::parse(&format!("init\nline from user {i}\n")).unwrap();
        let name = if i == 1 {
            "user_one_old".to_owned()
        } else {
            format!("user_{i}")
        };
        ReverseDelta::push_head(
            &mut history,
            DiscordId::from_u64(200_000 + i),
            name,
            1_700_000_000 + i as i64,
            CommitMessage::parse_strict(&format!("commit {i}")).unwrap(),
            content,
        )
        .unwrap();
    }
    ReverseDelta::push_head(
        &mut history,
        DiscordId::from_u64(200_001),
        "user_one_renamed".to_owned(),
        1_700_001_000,
        CommitMessage::parse_strict("renamed commit").unwrap(),
        GistContent::parse("init\nline from user 1\nextra1\nextra2\nextra3\n").unwrap(),
    )
    .unwrap();

    history_bytes = HistoryArchive::encode(&history).unwrap();
    let meta_req = InspectMetadataRequest { gzip_bytes: 512 };
    let resp =
        inspect_metadata_impl(&history_bytes, &serde_json::to_string(&meta_req).unwrap()).unwrap();
    match resp {
        WasmResponse::MetadataInspect { data } => {
            assert_eq!(data.top_contributors.len(), 15);
            assert_eq!(data.extra_contributors, 4);
            let u1 = data
                .top_contributors
                .iter()
                .find(|c| c.author_id == "200001")
                .expect("user 1 in top contributors");
            assert_eq!(u1.author_name, "user_one_renamed");
            assert_eq!(u1.commits, 2);
            assert!(data.formatted_text.contains("+4 more contributors"));
        }
        other => panic!("unexpected: {other:?}"),
    }
}

#[test]
fn log_commit_inspect_revert_and_settings_flow() {
    let (resp, h1) = make_initial_history("config", Some("json"), "{\n  \"a\": 1\n}\n");
    let h1_hash = match resp {
        WasmResponse::Card { card } => card.hash,
        other => panic!("unexpected: {other:?}"),
    };

    let d1_req = PrepareDraftRequest {
        base_hash: h1_hash,
        author_id: "100002".to_owned(),
        message: None,
        content: "{\n  \"a\": 2,\n  \"b\": 3\n}\n".to_owned(),
    };
    let (d1_resp, d1_bytes) =
        prepare_draft_impl(&h1, &serde_json::to_string(&d1_req).unwrap()).unwrap();
    let d1_hash = match d1_resp {
        WasmResponse::DraftPrepared { data } => {
            assert_eq!(data.commit_message, "Update config.json");
            data.draft_hash
        }
        other => panic!("unexpected: {other:?}"),
    };

    let modal_draft = read_draft_for_modal_impl(&d1_bytes).unwrap();
    assert!(matches!(modal_draft, WasmResponse::DraftModal { .. }));

    let diff_resp = inspect_diff_impl(&h1, &d1_bytes).unwrap();
    match diff_resp {
        WasmResponse::DiffInspect { data } => {
            assert!(data.diff_text.contains("-\"a\": 1") || data.diff_text.contains("-  \"a\": 1"));
            assert!(data.inline_ok);
        }
        other => panic!("unexpected: {other:?}"),
    }

    let c1_req = CommitDraftRequest {
        author_id: "100002".to_owned(),
        author_name: "bob".to_owned(),
        timestamp: 1_700_000_500,
        expected_draft_hash: d1_hash,
    };
    let (_, h2_opt) =
        commit_draft_impl(&h1, &d1_bytes, &serde_json::to_string(&c1_req).unwrap()).unwrap();
    let h2 = h2_opt.unwrap();

    let log_resp = inspect_log_impl(
        &h2,
        &serde_json::to_string(&InspectLogRequest {
            page: 0,
            page_size: Some(10),
        })
        .unwrap(),
    )
    .unwrap();
    match log_resp {
        WasmResponse::LogPage { data } => {
            assert_eq!(data.total_commits, 2);
            assert_eq!(data.entries.len(), 2);
            assert_eq!(data.entries[0].version, 2);
            assert_eq!(data.entries[1].version, 1);
        }
        other => panic!("unexpected: {other:?}"),
    }

    let (revert_resp, revert_draft_opt) = inspect_commit_impl(
        &h2,
        &serde_json::to_string(&InspectCommitRequest {
            version: 1,
            op: CommitInspectOp::PrepareRevert,
            author_id: Some("100001".to_owned()),
        })
        .unwrap(),
    )
    .unwrap();
    let revert_draft = revert_draft_opt.expect("revert draft bytes");
    let revert_hash = match revert_resp {
        WasmResponse::CommitInspect { data } => {
            assert!(
                data.revert_message
                    .as_deref()
                    .unwrap_or("")
                    .starts_with("Revert to v1 (")
            );
            data.draft_hash.unwrap()
        }
        other => panic!("unexpected: {other:?}"),
    };

    let c2_req = CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "alice".to_owned(),
        timestamp: 1_700_000_900,
        expected_draft_hash: revert_hash,
    };
    let (c2_resp, h3_opt) =
        commit_draft_impl(&h2, &revert_draft, &serde_json::to_string(&c2_req).unwrap()).unwrap();
    let h3 = h3_opt.unwrap();
    match c2_resp {
        WasmResponse::Card { card } => assert_eq!(card.version, 3),
        other => panic!("unexpected: {other:?}"),
    }

    let adv = inspect_advance_view_impl(&h3).unwrap();
    assert!(matches!(adv, WasmResponse::FormattedView { .. }));

    let blm = inspect_blame_impl(&h3).unwrap();
    assert!(matches!(blm, WasmResponse::FormattedView { .. }));

    let set_req = UpdateSettingsRequest {
        title: "renamed".to_owned(),
        ext: Some("md".to_owned()),
        deadline: None,
        allowed_editors: vec![PrincipalDto {
            kind: PrincipalKindDto::Role,
            id: "999999".to_owned(),
        }],
    };
    let (set_resp, h4) =
        update_settings_impl(&h3, &serde_json::to_string(&set_req).unwrap()).unwrap();
    match set_resp {
        WasmResponse::Card { card } => {
            assert_eq!(card.title, "renamed");
            assert_eq!(card.ext, "md");
            assert_eq!(card.deadline, None);
            assert_eq!(card.allowed_editors.len(), 1);
            assert_eq!(card.allowed_editors[0].kind, PrincipalKindDto::Role);
        }
        other => panic!("unexpected: {other:?}"),
    }
    let (_, meta, _) = HistoryArchive::read_head(&h4).unwrap();
    assert_eq!(
        meta.allowed_editors.as_slice(),
        &[Principal {
            kind: PrincipalKind::Role,
            id: DiscordId::from_u64(999_999)
        }]
    );
}

#[test]
fn checkpoint_boundary_reconstruction_and_blame_across_70_commits() {
    let mut snapshots = Vec::new();
    let initial = "alpha\nbeta\ngamma\n".to_owned();
    let (_, h1) = make_initial_history("checkpoint", Some("txt"), &initial);
    let mut history = HistoryArchive::decode(&h1).unwrap();
    snapshots.push(initial);

    for v in 2u32..=70 {
        let mut lines: Vec<String> = snapshots
            .last()
            .unwrap()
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
            CommitMessage::parse_strict(&format!("commit v{v}")).unwrap(),
            GistContent::parse(&next).unwrap(),
        )
        .unwrap();
        snapshots.push(next);
    }

    let bytes = HistoryArchive::encode(&history).unwrap();
    let (header, _, commits) = HistoryArchive::scan_headers(&bytes).unwrap();
    assert_eq!(header.commit_count, 70);
    assert_eq!(commits[0].payload_kind, PayloadKind::Keyframe);
    let v64 = commits.iter().find(|c| c.version.get() == 64).unwrap();
    assert_eq!(v64.payload_kind, PayloadKind::Keyframe);
    let v32 = commits.iter().find(|c| c.version.get() == 32).unwrap();
    assert_eq!(v32.payload_kind, PayloadKind::Keyframe);
    let v33 = commits.iter().find(|c| c.version.get() == 33).unwrap();
    assert_eq!(v33.payload_kind, PayloadKind::ReverseDelta);

    for (idx, expected) in snapshots.iter().enumerate() {
        let version = Version::from_u32((idx + 1) as u32).unwrap();
        let reconstructed = ReverseDelta::reconstruct_version(&commits, version).unwrap();
        assert_eq!(&reconstructed, expected, "mismatch at version {}", version.get());
    }

    let blame = BlameEngine::compute(&commits).unwrap();
    assert_eq!(blame[0].text, "alpha");
    assert_eq!(blame[0].version.get(), 1);
    for line in &blame {
        if let Some(rest) = line.text.strip_prefix("added_in_v") {
            let expected_v: u32 = rest.parse().unwrap();
            assert_eq!(line.version.get(), expected_v);
        }
    }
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
        let delta = ReverseDelta::encode(&c_str, &p_str).unwrap();
        let restored = ReverseDelta::apply(&c_str, &delta).unwrap();
        prop_assert_eq!(restored, p_str);
    }

    #[test]
    fn prop_draft_binary_roundtrip(
        base_hash in any::<[u8; 4]>(),
        author_id in any::<u64>(),
        message in "[a-zA-Z0-9 _.-]{0,60}",
        content in "[a-zA-Z0-9 \n]{0,200}",
    ) {
        let draft = DraftFile {
            base_hash: CommitHash::from_bytes(base_hash),
            author_id: DiscordId::from_u64(author_id),
            message: CommitMessage::parse_strict(&message).unwrap(),
            content: GistContent::parse(&content).unwrap(),
        };
        let encoded = DraftArchive::encode(&draft).unwrap();
        let decoded = DraftArchive::decode(&encoded).unwrap();
        prop_assert_eq!(decoded, draft);
    }

    #[test]
    fn prop_history_multi_commit_roundtrip_and_blame(
        edits in prop::collection::vec(prop::collection::vec("[a-z]{1,8}", 1..10), 2..40)
    ) {
        let first = format!("{}\n", edits[0].join("\n"));
        let (_, h1) = make_initial_history("prop", Some("txt"), &first);
        let mut history = HistoryArchive::decode(&h1).unwrap();
        let mut expected_snaps = vec![first];

        for (i, lines) in edits.iter().skip(1).enumerate() {
            let next = format!("{}\n", lines.join("\n"));
            if next == *expected_snaps.last().unwrap() {
                continue;
            }
            ReverseDelta::push_head(
                &mut history,
                DiscordId::from_u64(5000 + i as u64),
                format!("u{i}"),
                1_700_000_000 + i as i64,
                CommitMessage::parse_strict(&format!("m{i}")).unwrap(),
                GistContent::parse(&next).unwrap(),
            ).unwrap();
            expected_snaps.push(next);
        }

        let bytes = HistoryArchive::encode(&history).unwrap();
        let decoded = HistoryArchive::decode(&bytes).unwrap();
        prop_assert_eq!(decoded, history);

        let (_, _, headers) = HistoryArchive::scan_headers(&bytes).unwrap();
        for (idx, snap) in expected_snaps.iter().enumerate() {
            let v = Version::from_u32((idx + 1) as u32).unwrap();
            let got = ReverseDelta::reconstruct_version(&headers, v).unwrap();
            prop_assert_eq!(&got, snap);
        }

        let blame = BlameEngine::compute(&headers).unwrap();
        let head_lines: Vec<&str> = expected_snaps.last().unwrap().lines().collect();
        prop_assert_eq!(blame.len(), head_lines.len());
        for (b, expected_line) in blame.iter().zip(head_lines.iter()) {
            prop_assert_eq!(b.text, *expected_line);
            prop_assert!(b.version.get() >= 1 && b.version.get() <= expected_snaps.len() as u32);
            let c = headers.iter().find(|h| h.version == b.version).unwrap();
            prop_assert_eq!(b.hash, c.hash);
        }
    }
}
