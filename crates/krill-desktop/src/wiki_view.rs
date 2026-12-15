//! A wiki page in a centre tab: read once with `wiki.show` and drawn as tidied Markdown.
//!
//! The page is read when the tab is made and again on refresh or when the
//! workspace hears that a change batch was applied; nothing redraws on a timer.
//! The view holds the tidied lines only, capped by [`markdown::MAX_BLOCKS`] and
//! [`markdown::MAX_BYTES`], and is dropped with its tab.

use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

use gpui::{
    AnyElement, Context, EventEmitter, FontWeight, HighlightStyle, InteractiveText, IntoElement,
    Render, SharedString, StyledText, UnderlineStyle, WeakEntity, Window, div, prelude::*, px, rgb,
};
use krill_client::{Client, ClientError};
use krill_protocol::wiki::{ShowParams, ShowResult, WIKI_SHOW};

use crate::terminal_view::mono_family;
use crate::text;
use crate::theme;
use crate::wiki::links::{self, Target};
use crate::wiki::markdown::{self, Block, Kind, Style};
use crate::wiki::{self, PageRef};

/// How long reading a page may take.
const CALL_TIMEOUT: Duration = Duration::from_secs(20);
/// Widest the page text runs, so lines stay readable in a wide window.
const MAX_WIDTH: f32 = 780.0;
/// Indent of one list level.
const ITEM_INDENT: f32 = 18.0;

/// What the view tells the workspace.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WikiViewEvent {
    /// A link to another page was followed.
    Open(PageRef),
    /// The page's title changed, so the tab row redraws.
    Titled,
}

/// One drawn line with its styles worked out once.
struct Line {
    kind: Kind,
    text: SharedString,
    highlights: Vec<(Range<usize>, HighlightStyle)>,
    /// Followable links: their byte ranges and where they lead.
    links: Arc<[(Range<usize>, Target)]>,
}

/// A page read and tidied.
struct Loaded {
    title: Option<String>,
    summary: Option<String>,
    lines: Vec<Line>,
    cut: bool,
}

enum State {
    Loading,
    Ready(Loaded),
    Failed(String),
}

/// The view of one wiki page.
pub struct WikiView {
    client: Arc<Client>,
    page: PageRef,
    /// The title from the list, replaced by the page's own once read.
    title: String,
    state: State,
    /// Bumped on every read, so the answer of an older one is dropped.
    run: u64,
}

impl EventEmitter<WikiViewEvent> for WikiView {}

impl WikiView {
    /// Reads `page` on `client`; `title` names the tab until the page says otherwise.
    pub fn new(
        client: Arc<Client>,
        page: PageRef,
        title: String,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        let mut view = Self {
            client,
            page,
            title,
            state: State::Loading,
            run: 0,
        };
        view.reload(cx);
        view
    }

    /// The page shown.
    #[must_use]
    pub fn page(&self) -> &PageRef {
        &self.page
    }

    /// The title drawn on the tab.
    #[must_use]
    pub fn title(&self) -> &str {
        &self.title
    }

    /// Reads the page again; what is shown stays until the answer comes.
    pub fn reload(&mut self, cx: &mut Context<'_, Self>) {
        self.run += 1;
        let run = self.run;
        let client = Arc::clone(&self.client);
        let page = self.page.clone();
        let task = cx
            .background_executor()
            .spawn(async move { read(&client, &page) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| this.loaded(run, result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn loaded(&mut self, run: u64, result: Result<Loaded, String>, cx: &mut Context<'_, Self>) {
        if run != self.run {
            return;
        }
        self.state = match result {
            Ok(loaded) => {
                if let Some(title) = loaded.title.as_ref().filter(|title| **title != self.title) {
                    title.clone_into(&mut self.title);
                    cx.emit(WikiViewEvent::Titled);
                }
                State::Ready(loaded)
            }
            Err(reason) => State::Failed(reason),
        };
        cx.notify();
    }

    fn follow(&self, target: &Target, cx: &mut Context<'_, Self>) {
        match target {
            Target::Page(path) => cx.emit(WikiViewEvent::Open(self.page.sibling(path.clone()))),
            Target::Web(url) => cx.open_url(url),
        }
    }

    fn render_head(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap_2()
            .px_4()
            .py_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .text_xs()
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(rgb(theme::MUTED))
                    .child(self.page.location()),
            )
            .child(
                div()
                    .id("wiki-page-refresh")
                    .px_2()
                    .rounded_md()
                    .cursor_pointer()
                    .text_color(rgb(theme::MUTED))
                    .hover(|button| button.bg(rgb(theme::HOVER)))
                    .child(format!("↻ {}", text::wiki::REFRESH.get()))
                    .on_click(cx.listener(|this, _, _, cx| this.reload(cx))),
            )
            .into_any_element()
    }

    fn render_body(&self, cx: &Context<'_, Self>) -> AnyElement {
        let loaded = match &self.state {
            State::Loading => return notice(text::wiki::LOADING.get(), theme::MUTED),
            State::Failed(reason) => {
                return notice(text::wiki::page_failed(reason), theme::RED_TEXT);
            }
            State::Ready(loaded) => loaded,
        };
        let weak = cx.entity().downgrade();
        let lines = loaded
            .lines
            .iter()
            .enumerate()
            .map(|(index, line)| render_line(index, line, &weak));
        div()
            .flex()
            .flex_col()
            .w_full()
            .max_w(px(MAX_WIDTH))
            .px_6()
            .py_4()
            .text_sm()
            .text_color(rgb(theme::TEXT2))
            .child(
                div()
                    .text_xl()
                    .font_weight(FontWeight::BOLD)
                    .text_color(rgb(theme::TEXT))
                    .child(self.title.clone()),
            )
            .children(
                loaded
                    .summary
                    .clone()
                    .map(|summary| div().pb_2().text_color(rgb(theme::MUTED)).child(summary)),
            )
            .children(loaded.cut.then(|| {
                div()
                    .py_1()
                    .text_xs()
                    .text_color(rgb(theme::AMBER))
                    .child(text::wiki::PAGE_CUT.get())
            }))
            .children(loaded.lines.is_empty().then(|| {
                div()
                    .py_2()
                    .text_color(rgb(theme::MUTED))
                    .child(text::wiki::EMPTY_PAGE.get())
            }))
            .children(lines)
            .into_any_element()
    }
}

impl Render for WikiView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(rgb(theme::BG))
            .child(self.render_head(cx))
            .child(
                div()
                    .id("wiki-page-body")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .child(self.render_body(cx)),
            )
    }
}

/// Reads and tidies `page`; runs on the background executor.
fn read(client: &Client, page: &PageRef) -> Result<Loaded, String> {
    let params = ShowParams {
        path: page.path.clone(),
        hash_only: false,
        branch: page.branch.clone(),
    };
    let shown: ShowResult = client
        .call_with_timeout(WIKI_SHOW, &params, CALL_TIMEOUT)
        .map_err(|error: ClientError| wiki::error_text(&error))?;
    // A page the daemon sends without content reads as empty.
    let content = shown.content.unwrap_or_default();
    let (front, body) = wiki::split_front(&content);
    let doc = markdown::parse(body);
    let lines = doc
        .blocks
        .into_iter()
        .map(|block| line(&page.path, block))
        .collect();
    Ok(Loaded {
        title: front.title,
        summary: front.summary,
        lines,
        cut: doc.cut,
    })
}

/// Works out the highlights and followable links of `block`, on the page at `from`.
fn line(from: &str, block: Block) -> Line {
    let mut highlights = Vec::new();
    let mut followed = Vec::new();
    for (range, styles) in markdown::stretches(&block) {
        let target = styles
            .link
            .and_then(|index| block.marks.get(index))
            .and_then(|mark| match &mark.style {
                Style::Link(target) => links::resolve(from, target),
                Style::Bold | Style::Code => None,
            });
        let mut style = HighlightStyle::default();
        if styles.bold {
            style.font_weight = Some(FontWeight::BOLD);
        }
        if styles.code {
            style.color = Some(rgb(theme::AMBER).into());
            style.background_color = Some(rgb(theme::SURFACE).into());
        }
        if let Some(target) = target {
            style.color = Some(rgb(theme::BLUE).into());
            style.underline = Some(UnderlineStyle {
                thickness: px(1.0),
                color: Some(rgb(theme::BLUE).into()),
                wavy: false,
            });
            followed.push((range.clone(), target));
        }
        highlights.push((range, style));
    }
    Line {
        kind: block.kind,
        text: SharedString::from(block.text),
        highlights,
        links: followed.into(),
    }
}

fn render_line(index: usize, line: &Line, view: &WeakEntity<WikiView>) -> AnyElement {
    let words = || words(index, line, view);
    match &line.kind {
        Kind::Heading(level) => {
            let heading = div()
                .pt_2()
                .pb_1()
                .font_weight(FontWeight::BOLD)
                .text_color(rgb(theme::TEXT));
            match level {
                1 => heading.text_xl(),
                2 => heading.text_lg(),
                _ => heading.text_base(),
            }
            .child(words())
            .into_any_element()
        }
        Kind::Text => div().py_0p5().child(words()).into_any_element(),
        Kind::Item { depth, marker } => div()
            .flex()
            .py_0p5()
            .pl(px(
                ITEM_INDENT * f32::from(u16::try_from(*depth).unwrap_or(u16::MAX))
            ))
            .child(
                div()
                    .flex_none()
                    .w(px(ITEM_INDENT))
                    .text_color(rgb(theme::MUTED))
                    .child(marker.clone()),
            )
            .child(div().flex_1().min_w_0().child(words()))
            .into_any_element(),
        Kind::Quote => div()
            .my_0p5()
            .pl_3()
            .border_l_2()
            .border_color(rgb(theme::LINE4))
            .text_color(rgb(theme::TEXT4))
            .child(words())
            .into_any_element(),
        Kind::Code => div()
            .px_3()
            .bg(rgb(theme::SURFACE))
            .font_family(mono_family())
            .text_xs()
            .text_color(rgb(theme::CODE))
            .child(line.text.clone())
            .into_any_element(),
        Kind::Rule => div()
            .my_2()
            .h(px(1.0))
            .bg(rgb(theme::LINE2))
            .into_any_element(),
        Kind::Blank => div().h(px(10.0)).into_any_element(),
    }
}

/// The styled words of `line`; links follow when clicked.
fn words(index: usize, line: &Line, view: &WeakEntity<WikiView>) -> AnyElement {
    let styled = StyledText::new(line.text.clone()).with_highlights(line.highlights.clone());
    if line.links.is_empty() {
        return styled.into_any_element();
    }
    let ranges = line.links.iter().map(|(range, _)| range.clone()).collect();
    let links = Arc::clone(&line.links);
    let view = view.clone();
    InteractiveText::new(("wiki-line", index), styled)
        .on_click(ranges, move |which, _, cx| {
            if let Some((_, target)) = links.get(which) {
                drop(view.update(cx, |view, cx| view.follow(target, cx)));
            }
        })
        .into_any_element()
}

fn notice(words: impl Into<SharedString>, color: u32) -> AnyElement {
    div()
        .p_4()
        .text_sm()
        .text_color(rgb(color))
        .child(words.into())
        .into_any_element()
}
