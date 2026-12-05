use criterion::{Criterion, black_box, criterion_group, criterion_main};
use gistcord_core::codec::HistoryArchive;
use gistcord_core::delta::ReverseDelta;
use gistcord_core::domain::{CommitMessage, DiscordId, GistContent};
use gistcord_core::dto::{
    CommitDraftRequest, CreateGistRequest, InspectLogRequest, InspectMetadataRequest,
    PrepareDraftRequest, WasmResponse,
};
use gistcord_core::wasm::{
    commit_draft_impl, create_gist_impl, inspect_blame_impl, inspect_log_impl,
    inspect_metadata_impl, prepare_draft_impl, read_head_for_modal_impl,
};

fn build_500_commit_history() -> (Vec<u8>, String) {
    let mut lines: Vec<String> = (1..=40).map(|i| format!("const line_{i} = {i};")).collect();
    let init = format!("{}\n", lines.join("\n"));
    let req = CreateGistRequest {
        title: "benchmark".to_owned(),
        ext: Some("ts".to_owned()),
        content: init,
        author_id: "100001".to_owned(),
        author_name: "bench_user_0".to_owned(),
        timestamp: 1_700_000_000,
        deadline: None,
        allowed_editors: vec![],
    };
    let (_, h1) = create_gist_impl(&serde_json::to_string(&req).unwrap()).unwrap();
    let mut history = HistoryArchive::decode(&h1).unwrap();

    for v in 2u32..=499 {
        let idx = (v as usize) % lines.len();
        lines[idx] = format!("const line_{idx} = {v};");
        let next = format!("{}\n", lines.join("\n"));
        ReverseDelta::push_head(
            &mut history,
            DiscordId::from_u64(100_000 + u64::from(v % 20)),
            format!("bench_user_{}", v % 20),
            1_700_000_000 + i64::from(v),
            CommitMessage::parse_strict(&format!("update line {idx} in v{v}")).unwrap(),
            GistContent::parse(&next).unwrap(),
        )
        .unwrap();
    }

    let bytes = HistoryArchive::encode(&history).unwrap();
    let head_resp = read_head_for_modal_impl(&bytes).unwrap();
    let head_hash = match head_resp {
        WasmResponse::HeadModal { data } => data.head_hash,
        other => panic!("unexpected: {other:?}"),
    };
    (bytes, head_hash)
}

fn bench_gistcord(c: &mut Criterion) {
    let (history_bytes, head_hash) = build_500_commit_history();
    let draft_req = PrepareDraftRequest {
        base_hash: head_hash,
        author_id: "100001".to_owned(),
        message: Some("commit 500".to_owned()),
        content: "const line_0 = 500;\nconst added = true;\n".to_owned(),
    };
    let (draft_resp, draft_bytes) =
        prepare_draft_impl(&history_bytes, &serde_json::to_string(&draft_req).unwrap()).unwrap();
    let draft_hash = match draft_resp {
        WasmResponse::DraftPrepared { data } => data.draft_hash,
        other => panic!("unexpected: {other:?}"),
    };
    let commit_json = serde_json::to_string(&CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "bench_user_0".to_owned(),
        timestamp: 1_700_001_000,
        expected_draft_hash: draft_hash,
    })
    .unwrap();
    let log_json = serde_json::to_string(&InspectLogRequest {
        page: 0,
        page_size: Some(10),
    })
    .unwrap();
    let meta_json = serde_json::to_string(&InspectMetadataRequest { gzip_bytes: 4096 }).unwrap();

    c.bench_function("500_commits_head_read", |b| {
        b.iter(|| read_head_for_modal_impl(black_box(&history_bytes)).unwrap());
    });
    c.bench_function("500_commits_commit", |b| {
        b.iter(|| {
            commit_draft_impl(
                black_box(&history_bytes),
                black_box(&draft_bytes),
                black_box(&commit_json),
            )
            .unwrap()
        });
    });
    c.bench_function("500_commits_metadata", |b| {
        b.iter(|| inspect_metadata_impl(black_box(&history_bytes), black_box(&meta_json)).unwrap());
    });
    c.bench_function("500_commits_log", |b| {
        b.iter(|| inspect_log_impl(black_box(&history_bytes), black_box(&log_json)).unwrap());
    });
    c.bench_function("500_commits_blame", |b| {
        b.iter(|| inspect_blame_impl(black_box(&history_bytes)).unwrap());
    });
}

criterion_group!(benches, bench_gistcord);
criterion_main!(benches);
