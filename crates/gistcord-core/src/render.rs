use std::borrow::Cow;
use std::collections::HashMap;
use std::fmt::Write as _;

use crate::blame::BlameLine;
use crate::codec::{CommitHeader, MetadataRef};
use crate::constants::{
    BLAME_MAX_AUTHOR_CHARS, COMMIT_HASH_HEX_LEN, EMPTY_GIST_PLACEHOLDER, ESCAPED_TRIPLE_BACKTICK,
    INLINE_EPHEMERAL_CAP, MARKDOWN_EXTENSION, MAX_LOG_PAGE_SIZE, MAX_TOP_CONTRIBUTORS,
    TRIPLE_BACKTICK, V2_TEXT_BUDGET,
};
use crate::delta::ReverseDelta;
use crate::domain::{DiscordId, DisplayBudget};
use crate::dto::{CardRenderDto, ContributorDto, LogEntryDto};
use crate::error::CoreError;

#[derive(Debug)]
pub struct Renderer;

impl Renderer {
    #[must_use]
    pub fn escape_codeblock_backticks(content: &str) -> Cow<'_, str> {
        if !content.contains(TRIPLE_BACKTICK) {
            return Cow::Borrowed(content);
        }
        Cow::Owned(content.replace(TRIPLE_BACKTICK, ESCAPED_TRIPLE_BACKTICK))
    }

    #[must_use]
    pub fn format_body(ext: &str, content: &str) -> String {
        if ext == MARKDOWN_EXTENSION {
            if content.is_empty() {
                EMPTY_GIST_PLACEHOLDER.to_owned()
            } else {
                content.to_owned()
            }
        } else {
            let escaped = Self::escape_codeblock_backticks(content);
            let mut out = String::with_capacity(escaped.len() + ext.len() + 8);
            out.push_str(TRIPLE_BACKTICK);
            out.push_str(ext);
            out.push('\n');
            out.push_str(&escaped);
            out.push('\n');
            out.push_str(TRIPLE_BACKTICK);
            out
        }
    }

    /// # Errors
    ///
    /// Returns [`CoreError`] if validation or decoding fails.
    pub fn public_card(
        metadata: &MetadataRef<'_>,
        head: &CommitHeader<'_>,
        commit_count: u32,
        head_content: &str,
        now_unix: i64,
    ) -> Result<CardRenderDto, CoreError> {
        let mut hex_buf = [0u8; COMMIT_HASH_HEX_LEN];
        let hash_str = head.hash.to_hex7_str(&mut hex_buf);
        let deadline_expired = metadata
            .deadline
            .is_some_and(|deadline| now_unix > deadline);
        let is_read_only = !metadata.editable || deadline_expired;

        let mut header_text = String::with_capacity(256);
        let _ = writeln!(header_text, "**{}** (`{}`)", metadata.title, metadata.ext);
        let _ = writeln!(
            header_text,
            "-# <@{}>: {}",
            head.author_id.as_u64(),
            head.message
        );
        let _ = write!(header_text, "-# **v{}** · `{hash_str}`", head.version.get());
        if let Some(deadline) = metadata.deadline {
            if is_read_only {
                header_text.push_str(" · Read-only");
            } else {
                let _ = write!(header_text, " · Locks <t:{deadline}:R>");
            }
        } else if is_read_only {
            header_text.push_str(" · Read-only");
        }
        if metadata.spoiler {
            header_text.push_str(" · Spoiler");
        }

        let body_text = if metadata.spoiler {
            "||Spoiler gist — click **Reveal** to view content privately.||".to_owned()
        } else {
            Self::format_body(metadata.ext, head_content)
        };
        let _ = DisplayBudget::check(&header_text, &body_text)?;

        Ok(CardRenderDto {
            header_text,
            body_text,
            title: metadata.title.to_owned(),
            ext: metadata.ext.to_owned(),
            version: head.version.get(),
            hash: hash_str.to_owned(),
            created_by_id: metadata.created_by_id.to_string(),
            created_by_name: metadata.created_by_name.to_owned(),
            created_at: metadata.created_at,
            updated_by_id: head.author_id.to_string(),
            updated_by_name: head.author_name.to_owned(),
            updated_at: head.timestamp,
            commit_message: head.message.to_owned(),
            deadline: metadata.deadline,
            is_read_only,
            editable: metadata.editable,
            spoiler: metadata.spoiler,
            allowed_editors: metadata.allowed_editors.to_dtos(),
            commit_count,
        })
    }

    #[must_use]
    pub fn advance_view(content: &str) -> (String, usize, bool) {
        let lines = ReverseDelta::split_lines(content);
        let width = lines.len().max(1).to_string().len();
        let mut out = String::with_capacity(content.len() + lines.len() * (width + 4));
        for (idx, line) in lines.iter().enumerate() {
            if idx > 0 {
                out.push('\n');
            }
            let stripped = line.trim_end_matches('\n');
            let _ = write!(out, "{:>width$} | {stripped}", idx + 1);
        }
        let char_count = out.chars().count();
        (out, char_count, char_count <= INLINE_EPHEMERAL_CAP)
    }

    #[must_use]
    pub fn blame_view(blame_lines: &[BlameLine<'_>]) -> (String, usize, bool) {
        let max_author = blame_lines
            .iter()
            .map(|l| l.author_name.chars().count().min(BLAME_MAX_AUTHOR_CHARS))
            .max()
            .unwrap_or(0);
        let mut out =
            String::with_capacity((blame_lines.len() * (max_author + 32)).min(V2_TEXT_BUDGET * 2));
        let mut hex_buf = [0u8; COMMIT_HASH_HEX_LEN];

        for (idx, line) in blame_lines.iter().enumerate() {
            if idx > 0 {
                out.push('\n');
            }
            let hash_str = line.hash.to_hex7_str(&mut hex_buf);
            out.push_str(hash_str);
            out.push(' ');
            let mut written_chars = 0usize;
            for ch in line.author_name.chars().take(BLAME_MAX_AUTHOR_CHARS) {
                out.push(ch);
                written_chars += 1;
            }
            for _ in written_chars..max_author {
                out.push(' ');
            }
            out.push_str(" | ");
            out.push_str(line.text);
        }

        let char_count = out.chars().count();
        (out, char_count, char_count <= INLINE_EPHEMERAL_CAP)
    }

    #[must_use]
    pub fn log_page(
        metadata: &MetadataRef<'_>,
        commits: &[CommitHeader<'_>],
        requested_page: usize,
        page_size: usize,
    ) -> (usize, usize, Vec<LogEntryDto>, String) {
        let size = page_size.clamp(1, MAX_LOG_PAGE_SIZE);
        let total = commits.len();
        let total_pages = total.div_ceil(size).max(1);
        let page = requested_page.min(total_pages.saturating_sub(1));
        let start = page * size;
        let end = (start + size).min(total);

        let slice = commits.get(start..end).unwrap_or(&[]);
        let mut entries = Vec::with_capacity(slice.len());
        let mut formatted = String::with_capacity(slice.len() * 96 + 64);
        let _ = write!(
            formatted,
            "### Commit Log: {} (`{}`) — Page {}/{}",
            metadata.title,
            metadata.ext,
            page + 1,
            total_pages
        );

        let mut hex_buf = [0u8; COMMIT_HASH_HEX_LEN];
        for commit in slice {
            let hash_str = commit.hash.to_hex7_str(&mut hex_buf);
            let _ = write!(
                formatted,
                "\n`v{0}` · `{hash_str}` · `+{1}/-{2}` · {3} · <@{5}> `{4}@{5}` · <t:{6}:R>",
                commit.version.get(),
                commit.added,
                commit.removed,
                commit.message,
                commit.author_name,
                commit.author_id.as_u64(),
                commit.timestamp
            );
            entries.push(LogEntryDto {
                version: commit.version.get(),
                hash: hash_str.to_owned(),
                author_id: commit.author_id.to_string(),
                author_name: commit.author_name.to_owned(),
                timestamp: commit.timestamp,
                added: commit.added,
                removed: commit.removed,
                message: commit.message.to_owned(),
            });
        }

        (page, total_pages, entries, formatted)
    }

    #[must_use]
    pub fn aggregate_contributors(commits: &[CommitHeader<'_>]) -> (Vec<ContributorDto>, usize) {
        struct Accum<'a> {
            author_id: DiscordId,
            author_name: &'a str,
            commits: u32,
            added: u64,
            removed: u64,
        }

        let mut map: HashMap<u64, Accum<'_>> = HashMap::with_capacity(32);
        for commit in commits {
            map.entry(commit.author_id.as_u64())
                .and_modify(|acc| {
                    acc.commits = acc.commits.saturating_add(1);
                    acc.added = acc.added.saturating_add(u64::from(commit.added));
                    acc.removed = acc.removed.saturating_add(u64::from(commit.removed));
                })
                .or_insert_with(|| Accum {
                    author_id: commit.author_id,
                    author_name: commit.author_name,
                    commits: 1,
                    added: u64::from(commit.added),
                    removed: u64::from(commit.removed),
                });
        }

        let mut ranked: Vec<Accum<'_>> = map.into_values().collect();
        ranked.sort_by(|a, b| {
            let churn_a = a.added.saturating_add(a.removed);
            let churn_b = b.added.saturating_add(b.removed);
            churn_b
                .cmp(&churn_a)
                .then_with(|| b.commits.cmp(&a.commits))
                .then_with(|| b.added.cmp(&a.added))
                .then_with(|| a.author_id.cmp(&b.author_id))
        });

        let extra = ranked.len().saturating_sub(MAX_TOP_CONTRIBUTORS);
        let top = ranked
            .into_iter()
            .take(MAX_TOP_CONTRIBUTORS)
            .map(|c| ContributorDto {
                author_id: c.author_id.to_string(),
                author_name: c.author_name.to_owned(),
                commits: c.commits,
                added: c.added,
                removed: c.removed,
            })
            .collect();
        (top, extra)
    }

    #[must_use]
    pub fn metadata_view(
        metadata: &MetadataRef<'_>,
        head: &CommitHeader<'_>,
        commit_count: u32,
        raw_bytes: usize,
        gzip_bytes: usize,
        top_contributors: &[ContributorDto],
        extra_contributors: usize,
    ) -> String {
        let mut hex_buf = [0u8; COMMIT_HASH_HEX_LEN];
        let hash_str = head.hash.to_hex7_str(&mut hex_buf);

        let mut out = String::with_capacity(512 + top_contributors.len() * 80);
        let _ = writeln!(
            out,
            "**Version:** `v{}` (`{hash_str}`) · **Commits:** `{commit_count}`",
            head.version.get()
        );
        let _ = writeln!(
            out,
            "**History Size:** `{raw_bytes}` bytes raw · `{gzip_bytes}` bytes gzip"
        );
        let _ = writeln!(
            out,
            "**Created:** <@{1}> `{0}@{1}` at <t:{2}:F>",
            metadata.created_by_name,
            metadata.created_by_id.as_u64(),
            metadata.created_at
        );
        let _ = writeln!(
            out,
            "**Last Updated:** <@{1}> `{0}@{1}` at <t:{2}:F>",
            head.author_name,
            head.author_id.as_u64(),
            head.timestamp
        );
        if metadata.allowed_editors.as_slice().is_empty() {
            let _ = writeln!(out, "**Edit Access:** Anyone in this chat");
        } else {
            let _ = writeln!(
                out,
                "**Edit Access:** {} allowed editor(s)",
                metadata.allowed_editors.as_slice().len()
            );
        }
        match metadata.deadline {
            None => {
                let _ = writeln!(out, "**Edit Deadline:** Unlimited");
            }
            Some(ts) => {
                let _ = writeln!(out, "**Edit Deadline:** <t:{ts}:F> (<t:{ts}:R>)");
            }
        }
        out.push_str("\n**Top Contributors:**");
        for (idx, contributor) in top_contributors.iter().enumerate() {
            let _ = write!(
                out,
                "\n{0}. <@{2}> `{1}@{2}` — {3} commit(s), `+{4}/-{5}`",
                idx + 1,
                contributor.author_name,
                contributor.author_id,
                contributor.commits,
                contributor.added,
                contributor.removed
            );
        }
        if extra_contributors > 0 {
            let _ = write!(out, "\n+{extra_contributors} more contributors");
        }
        out
    }
}
