use std::hint::black_box;

use criterion::{Criterion, criterion_group, criterion_main};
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

struct BenchFixture {
    history_bytes: Vec<u8>,
    draft_bytes: Vec<u8>,
    commit_json: String,
    log_json: String,
    meta_json: String,
}

fn build_fixture() -> Result<BenchFixture, Box<dyn std::error::Error>> {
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
        editable: true,
        spoiler: false,
        commit_message: None,
    };
    let (_, h1) = create_gist_impl(&serde_json::to_string(&req)?)?;
    let mut history = HistoryArchive::decode(&h1)?;

    for v in 2u32..=499 {
        let idx = (v as usize) % lines.len();
        if let Some(slot) = lines.get_mut(idx) {
            *slot = format!("const line_{idx} = {v};");
        }
        let next = format!("{}\n", lines.join("\n"));
        ReverseDelta::push_head(
            &mut history,
            DiscordId::from_u64(100_000 + u64::from(v % 20)),
            format!("bench_user_{}", v % 20),
            1_700_000_000 + i64::from(v),
            CommitMessage::parse_strict(&format!("update line {idx} in v{v}"))?,
            GistContent::parse(&next)?,
        )?;
    }

    let history_bytes = HistoryArchive::encode(&history)?;
    let head_resp = read_head_for_modal_impl(&history_bytes)?;
    let WasmResponse::HeadModal { data: head_data } = head_resp else {
        return Err("expected HeadModal response".into());
    };

    let draft_req = PrepareDraftRequest {
        base_hash: head_data.head_hash,
        author_id: "100001".to_owned(),
        message: Some("commit 500".to_owned()),
        content: "const line_0 = 500;\nconst added = true;\n".to_owned(),
        encrypted_anchor: None,
    };
    let (draft_resp, draft_bytes) =
        prepare_draft_impl(&history_bytes, &serde_json::to_string(&draft_req)?)?;
    let WasmResponse::DraftPrepared { data: draft_data } = draft_resp else {
        return Err("expected DraftPrepared response".into());
    };

    let commit_json = serde_json::to_string(&CommitDraftRequest {
        author_id: "100001".to_owned(),
        author_name: "bench_user_0".to_owned(),
        timestamp: 1_700_001_000,
        expected_draft_hash: draft_data.draft_hash,
    })?;
    let log_json = serde_json::to_string(&InspectLogRequest {
        page: 0,
        page_size: Some(10),
    })?;
    let meta_json = serde_json::to_string(&InspectMetadataRequest { gzip_bytes: 4096 })?;

    Ok(BenchFixture {
        history_bytes,
        draft_bytes,
        commit_json,
        log_json,
        meta_json,
    })
}

fn bench_gistcord(c: &mut Criterion) {
    let Ok(fixture) = build_fixture() else {
        return;
    };

    c.bench_function("500_commits_head_read", |b| {
        b.iter(|| read_head_for_modal_impl(black_box(&fixture.history_bytes)));
    });
    c.bench_function("500_commits_commit", |b| {
        b.iter(|| {
            commit_draft_impl(
                black_box(&fixture.history_bytes),
                black_box(&fixture.draft_bytes),
                black_box(&fixture.commit_json),
            )
        });
    });
    c.bench_function("500_commits_metadata", |b| {
        b.iter(|| {
            inspect_metadata_impl(
                black_box(&fixture.history_bytes),
                black_box(&fixture.meta_json),
            )
        });
    });
    c.bench_function("500_commits_log", |b| {
        b.iter(|| {
            inspect_log_impl(
                black_box(&fixture.history_bytes),
                black_box(&fixture.log_json),
            )
        });
    });
    c.bench_function("500_commits_blame", |b| {
        b.iter(|| inspect_blame_impl(black_box(&fixture.history_bytes)));
    });
}

criterion_group!(benches, bench_gistcord);
criterion_main!(benches);
