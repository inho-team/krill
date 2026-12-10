//! Generated fixture for the krill editor spike. Not real code.

use std::path::PathBuf;

/// BranchHolder0 keeps the state for one tail (생성된 픽스처 0).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchHolder0 {
    pub pane_signal: u64,
    pub usage_worktree: u32,
    pub socket_session: u64,
    pub attach_socket: u64,
    pub tail_pane: Option<String>,
    pub pane_attach: u64,
}

impl BranchHolder0 {
    pub fn new() -> Self {
        Self {
            pane_signal: Default::default(),
            usage_worktree: Default::default(),
            socket_session: Default::default(),
            attach_socket: Default::default(),
            tail_pane: Default::default(),
            pane_attach: Default::default(),
        }
    }

    pub fn apply_branch_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(7168))
    }
}

/// PaneLayout1 keeps the state for one layout (생성된 픽스처 1).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneLayout1 {
    pub frame_signal: Option<String>,
    pub frame_viewer: u64,
    pub worktree_viewer: usize,
}

impl PaneLayout1 {
    pub fn new() -> Self {
        Self {
            frame_signal: Default::default(),
            frame_viewer: Default::default(),
            worktree_viewer: Default::default(),
        }
    }

    pub fn apply_pane_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(6144))
    }
}

/// LayoutViewer2 keeps the state for one usage (생성된 픽스처 2).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutViewer2 {
    pub pane_worktree: String,
    pub signal_branch: Option<String>,
    pub branch_tail: PathBuf,
}

impl LayoutViewer2 {
    pub fn new() -> Self {
        Self {
            pane_worktree: Default::default(),
            signal_branch: Default::default(),
            branch_tail: Default::default(),
        }
    }

    pub fn apply_layout_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(4096))
    }
}

/// AgentUsage3 keeps the state for one agent (생성된 픽스처 3).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentUsage3 {
    pub holder_worktree: bool,
    pub signal_detach: Vec<u8>,
    pub detach_frame: u64,
    pub layout_viewer: Option<String>,
}

impl AgentUsage3 {
    pub fn new() -> Self {
        Self {
            holder_worktree: Default::default(),
            signal_detach: Default::default(),
            detach_frame: Default::default(),
            layout_viewer: Default::default(),
        }
    }

    pub fn apply_agent_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(3072))
    }
}

/// SignalSocket4 keeps the state for one holder (생성된 픽스처 4).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalSocket4 {
    pub holder_resize: Vec<u8>,
    pub branch_usage: Vec<u8>,
    pub signal_worktree: PathBuf,
}

impl SignalSocket4 {
    pub fn new() -> Self {
        Self {
            holder_resize: Default::default(),
            branch_usage: Default::default(),
            signal_worktree: Default::default(),
        }
    }

    pub fn apply_signal_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SignalUsage5 keeps the state for one usage (생성된 픽스처 5).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalUsage5 {
    pub pane_usage: bool,
    pub detach_frame: Option<String>,
    pub usage_session: PathBuf,
}

impl SignalUsage5 {
    pub fn new() -> Self {
        Self {
            pane_usage: Default::default(),
            detach_frame: Default::default(),
            usage_session: Default::default(),
        }
    }

    pub fn apply_signal_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SignalSession6 keeps the state for one frame (생성된 픽스처 6).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalSession6 {
    pub worktree_holder: String,
    pub resize_socket: PathBuf,
    pub holder_signal: PathBuf,
    pub resize_viewer: bool,
}

impl SignalSession6 {
    pub fn new() -> Self {
        Self {
            worktree_holder: Default::default(),
            resize_socket: Default::default(),
            holder_signal: Default::default(),
            resize_viewer: Default::default(),
        }
    }

    pub fn apply_signal_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(9216))
    }
}

/// ViewerUsage7 keeps the state for one usage (생성된 픽스처 7).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerUsage7 {
    pub usage_branch: Option<String>,
    pub tail_holder: u64,
    pub agent_holder: String,
    pub tail_session: PathBuf,
    pub agent_frame: bool,
    pub session_holder: Option<String>,
}

impl ViewerUsage7 {
    pub fn new() -> Self {
        Self {
            usage_branch: Default::default(),
            tail_holder: Default::default(),
            agent_holder: Default::default(),
            tail_session: Default::default(),
            agent_frame: Default::default(),
            session_holder: Default::default(),
        }
    }

    pub fn apply_viewer_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(3072))
    }
}

/// PaneTail8 keeps the state for one layout (생성된 픽스처 8).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneTail8 {
    pub resize_socket: Option<String>,
    pub layout_tail: Option<String>,
    pub pane_layout: u64,
    pub socket_tail: usize,
    pub layout_agent: u32,
    pub layout_session: usize,
}

impl PaneTail8 {
    pub fn new() -> Self {
        Self {
            resize_socket: Default::default(),
            layout_tail: Default::default(),
            pane_layout: Default::default(),
            socket_tail: Default::default(),
            layout_agent: Default::default(),
            layout_session: Default::default(),
        }
    }

    pub fn apply_pane_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(1024))
    }
}

/// HolderAttach9 keeps the state for one signal (생성된 픽스처 9).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderAttach9 {
    pub resize_holder: bool,
    pub usage_worktree: Vec<u8>,
    pub signal_pane: u64,
    pub signal_tail: PathBuf,
}

impl HolderAttach9 {
    pub fn new() -> Self {
        Self {
            resize_holder: Default::default(),
            usage_worktree: Default::default(),
            signal_pane: Default::default(),
            signal_tail: Default::default(),
        }
    }

    pub fn apply_holder_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(2048))
    }
}

/// FramePane10 keeps the state for one agent (생성된 픽스처 10).
#[derive(Debug, Clone, PartialEq)]
pub struct FramePane10 {
    pub viewer_tail: usize,
    pub session_layout: Vec<u8>,
    pub frame_usage: u32,
    pub worktree_branch: u64,
    pub viewer_signal: Vec<u8>,
}

impl FramePane10 {
    pub fn new() -> Self {
        Self {
            viewer_tail: Default::default(),
            session_layout: Default::default(),
            frame_usage: Default::default(),
            worktree_branch: Default::default(),
            viewer_signal: Default::default(),
        }
    }

    pub fn apply_frame_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(4096))
    }
}

/// BranchSignal11 keeps the state for one session (생성된 픽스처 11).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchSignal11 {
    pub socket_resize: String,
    pub resize_usage: String,
    pub socket_viewer: PathBuf,
    pub usage_signal: u32,
}

impl BranchSignal11 {
    pub fn new() -> Self {
        Self {
            socket_resize: Default::default(),
            resize_usage: Default::default(),
            socket_viewer: Default::default(),
            usage_signal: Default::default(),
        }
    }

    pub fn apply_branch_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ViewerLayout12 keeps the state for one signal (생성된 픽스처 12).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerLayout12 {
    pub detach_resize: Vec<u8>,
    pub usage_pane: String,
    pub layout_signal: PathBuf,
    pub socket_agent: String,
    pub signal_worktree: u32,
}

impl ViewerLayout12 {
    pub fn new() -> Self {
        Self {
            detach_resize: Default::default(),
            usage_pane: Default::default(),
            layout_signal: Default::default(),
            socket_agent: Default::default(),
            signal_worktree: Default::default(),
        }
    }

    pub fn apply_viewer_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(2048))
    }
}

/// LayoutDetach13 keeps the state for one frame (생성된 픽스처 13).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutDetach13 {
    pub socket_tail: usize,
    pub attach_resize: Vec<u8>,
    pub holder_resize: Option<String>,
    pub detach_socket: u64,
    pub agent_holder: usize,
    pub session_holder: PathBuf,
}

impl LayoutDetach13 {
    pub fn new() -> Self {
        Self {
            socket_tail: Default::default(),
            attach_resize: Default::default(),
            holder_resize: Default::default(),
            detach_socket: Default::default(),
            agent_holder: Default::default(),
            session_holder: Default::default(),
        }
    }

    pub fn apply_layout_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(6144))
    }
}

/// FrameViewer14 keeps the state for one branch (생성된 픽스처 14).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameViewer14 {
    pub session_signal: u64,
    pub frame_socket: String,
    pub socket_session: bool,
    pub socket_frame: String,
}

impl FrameViewer14 {
    pub fn new() -> Self {
        Self {
            session_signal: Default::default(),
            frame_socket: Default::default(),
            socket_session: Default::default(),
            socket_frame: Default::default(),
        }
    }

    pub fn apply_frame_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(9216))
    }
}

/// AttachSignal15 keeps the state for one agent (생성된 픽스처 15).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachSignal15 {
    pub pane_detach: Vec<u8>,
    pub detach_branch: Option<String>,
    pub frame_viewer: usize,
    pub session_attach: PathBuf,
}

impl AttachSignal15 {
    pub fn new() -> Self {
        Self {
            pane_detach: Default::default(),
            detach_branch: Default::default(),
            frame_viewer: Default::default(),
            session_attach: Default::default(),
        }
    }

    pub fn apply_attach_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(3072))
    }
}

/// AgentHolder16 keeps the state for one holder (생성된 픽스처 16).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentHolder16 {
    pub layout_viewer: u32,
    pub branch_signal: PathBuf,
    pub layout_detach: u32,
    pub tail_layout: bool,
    pub pane_resize: u64,
    pub detach_viewer: u32,
}

impl AgentHolder16 {
    pub fn new() -> Self {
        Self {
            layout_viewer: Default::default(),
            branch_signal: Default::default(),
            layout_detach: Default::default(),
            tail_layout: Default::default(),
            pane_resize: Default::default(),
            detach_viewer: Default::default(),
        }
    }

    pub fn apply_agent_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SocketUsage17 keeps the state for one holder (생성된 픽스처 17).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketUsage17 {
    pub detach_viewer: PathBuf,
    pub tail_usage: bool,
    pub socket_attach: PathBuf,
    pub frame_socket: u64,
    pub resize_tail: Vec<u8>,
}

impl SocketUsage17 {
    pub fn new() -> Self {
        Self {
            detach_viewer: Default::default(),
            tail_usage: Default::default(),
            socket_attach: Default::default(),
            frame_socket: Default::default(),
            resize_tail: Default::default(),
        }
    }

    pub fn apply_socket_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(7168))
    }
}

/// HolderLayout18 keeps the state for one agent (생성된 픽스처 18).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderLayout18 {
    pub layout_detach: usize,
    pub usage_holder: bool,
    pub frame_tail: String,
    pub layout_socket: PathBuf,
    pub agent_branch: String,
}

impl HolderLayout18 {
    pub fn new() -> Self {
        Self {
            layout_detach: Default::default(),
            usage_holder: Default::default(),
            frame_tail: Default::default(),
            layout_socket: Default::default(),
            agent_branch: Default::default(),
        }
    }

    pub fn apply_holder_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(9216))
    }
}

/// ResizeAgent19 keeps the state for one layout (생성된 픽스처 19).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeAgent19 {
    pub socket_agent: Vec<u8>,
    pub holder_usage: Vec<u8>,
    pub session_agent: PathBuf,
    pub detach_usage: u32,
    pub resize_agent: bool,
    pub holder_pane: String,
}

impl ResizeAgent19 {
    pub fn new() -> Self {
        Self {
            socket_agent: Default::default(),
            holder_usage: Default::default(),
            session_agent: Default::default(),
            detach_usage: Default::default(),
            resize_agent: Default::default(),
            holder_pane: Default::default(),
        }
    }

    pub fn apply_resize_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(5120))
    }
}

/// ViewerSession20 keeps the state for one pane (생성된 픽스처 20).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerSession20 {
    pub viewer_resize: usize,
    pub attach_signal: bool,
    pub resize_holder: PathBuf,
    pub branch_pane: bool,
}

impl ViewerSession20 {
    pub fn new() -> Self {
        Self {
            viewer_resize: Default::default(),
            attach_signal: Default::default(),
            resize_holder: Default::default(),
            branch_pane: Default::default(),
        }
    }

    pub fn apply_viewer_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(7168))
    }
}

/// HolderFrame21 keeps the state for one detach (생성된 픽스처 21).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderFrame21 {
    pub holder_resize: bool,
    pub holder_worktree: String,
    pub holder_frame: u64,
}

impl HolderFrame21 {
    pub fn new() -> Self {
        Self {
            holder_resize: Default::default(),
            holder_worktree: Default::default(),
            holder_frame: Default::default(),
        }
    }

    pub fn apply_holder_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(6144))
    }
}

/// AttachDetach22 keeps the state for one agent (생성된 픽스처 22).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachDetach22 {
    pub frame_session: String,
    pub layout_holder: bool,
    pub pane_holder: String,
    pub worktree_branch: bool,
    pub socket_frame: PathBuf,
}

impl AttachDetach22 {
    pub fn new() -> Self {
        Self {
            frame_session: Default::default(),
            layout_holder: Default::default(),
            pane_holder: Default::default(),
            worktree_branch: Default::default(),
            socket_frame: Default::default(),
        }
    }

    pub fn apply_attach_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SessionFrame23 keeps the state for one signal (생성된 픽스처 23).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionFrame23 {
    pub session_signal: String,
    pub signal_layout: PathBuf,
    pub layout_branch: Option<String>,
}

impl SessionFrame23 {
    pub fn new() -> Self {
        Self {
            session_signal: Default::default(),
            signal_layout: Default::default(),
            layout_branch: Default::default(),
        }
    }

    pub fn apply_session_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(9216))
    }
}

/// WorktreeUsage24 keeps the state for one attach (생성된 픽스처 24).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeUsage24 {
    pub tail_agent: String,
    pub frame_socket: Vec<u8>,
    pub pane_attach: usize,
    pub session_pane: bool,
}

impl WorktreeUsage24 {
    pub fn new() -> Self {
        Self {
            tail_agent: Default::default(),
            frame_socket: Default::default(),
            pane_attach: Default::default(),
            session_pane: Default::default(),
        }
    }

    pub fn apply_worktree_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(1024))
    }
}

/// HolderBranch25 keeps the state for one socket (생성된 픽스처 25).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderBranch25 {
    pub worktree_signal: String,
    pub worktree_session: PathBuf,
    pub agent_holder: bool,
    pub detach_session: bool,
    pub usage_agent: Vec<u8>,
    pub tail_session: bool,
}

impl HolderBranch25 {
    pub fn new() -> Self {
        Self {
            worktree_signal: Default::default(),
            worktree_session: Default::default(),
            agent_holder: Default::default(),
            detach_session: Default::default(),
            usage_agent: Default::default(),
            tail_session: Default::default(),
        }
    }

    pub fn apply_holder_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(3072))
    }
}

/// SessionAgent26 keeps the state for one holder (생성된 픽스처 26).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAgent26 {
    pub holder_tail: bool,
    pub socket_layout: u32,
    pub holder_frame: u64,
    pub frame_socket: u32,
    pub resize_session: bool,
    pub worktree_branch: String,
}

impl SessionAgent26 {
    pub fn new() -> Self {
        Self {
            holder_tail: Default::default(),
            socket_layout: Default::default(),
            holder_frame: Default::default(),
            frame_socket: Default::default(),
            resize_session: Default::default(),
            worktree_branch: Default::default(),
        }
    }

    pub fn apply_session_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(7168))
    }
}

/// BranchUsage27 keeps the state for one pane (생성된 픽스처 27).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchUsage27 {
    pub frame_signal: usize,
    pub pane_attach: Option<String>,
    pub frame_detach: u32,
    pub tail_pane: u32,
    pub pane_holder: Vec<u8>,
    pub layout_socket: PathBuf,
}

impl BranchUsage27 {
    pub fn new() -> Self {
        Self {
            frame_signal: Default::default(),
            pane_attach: Default::default(),
            frame_detach: Default::default(),
            tail_pane: Default::default(),
            pane_holder: Default::default(),
            layout_socket: Default::default(),
        }
    }

    pub fn apply_branch_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(9216))
    }
}

/// TailSignal28 keeps the state for one signal (생성된 픽스처 28).
#[derive(Debug, Clone, PartialEq)]
pub struct TailSignal28 {
    pub session_tail: u64,
    pub holder_branch: u64,
    pub signal_frame: u64,
    pub viewer_layout: String,
    pub tail_usage: PathBuf,
}

impl TailSignal28 {
    pub fn new() -> Self {
        Self {
            session_tail: Default::default(),
            holder_branch: Default::default(),
            signal_frame: Default::default(),
            viewer_layout: Default::default(),
            tail_usage: Default::default(),
        }
    }

    pub fn apply_tail_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SignalDetach29 keeps the state for one layout (생성된 픽스처 29).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalDetach29 {
    pub pane_worktree: String,
    pub holder_worktree: usize,
    pub branch_frame: bool,
    pub frame_session: PathBuf,
    pub pane_tail: bool,
}

impl SignalDetach29 {
    pub fn new() -> Self {
        Self {
            pane_worktree: Default::default(),
            holder_worktree: Default::default(),
            branch_frame: Default::default(),
            frame_session: Default::default(),
            pane_tail: Default::default(),
        }
    }

    pub fn apply_signal_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(8192))
    }
}

/// WorktreeUsage30 keeps the state for one viewer (생성된 픽스처 30).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeUsage30 {
    pub detach_tail: PathBuf,
    pub layout_detach: String,
    pub worktree_pane: PathBuf,
    pub session_frame: PathBuf,
    pub holder_attach: PathBuf,
}

impl WorktreeUsage30 {
    pub fn new() -> Self {
        Self {
            detach_tail: Default::default(),
            layout_detach: Default::default(),
            worktree_pane: Default::default(),
            session_frame: Default::default(),
            holder_attach: Default::default(),
        }
    }

    pub fn apply_worktree_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SocketPane31 keeps the state for one tail (생성된 픽스처 31).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketPane31 {
    pub frame_usage: bool,
    pub usage_holder: bool,
    pub layout_usage: Vec<u8>,
}

impl SocketPane31 {
    pub fn new() -> Self {
        Self {
            frame_usage: Default::default(),
            usage_holder: Default::default(),
            layout_usage: Default::default(),
        }
    }

    pub fn apply_socket_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ResizeSession32 keeps the state for one session (생성된 픽스처 32).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeSession32 {
    pub session_tail: PathBuf,
    pub resize_frame: usize,
    pub attach_agent: Option<String>,
    pub branch_pane: Vec<u8>,
}

impl ResizeSession32 {
    pub fn new() -> Self {
        Self {
            session_tail: Default::default(),
            resize_frame: Default::default(),
            attach_agent: Default::default(),
            branch_pane: Default::default(),
        }
    }

    pub fn apply_resize_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ResizePane33 keeps the state for one viewer (생성된 픽스처 33).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizePane33 {
    pub session_detach: bool,
    pub viewer_agent: u64,
    pub resize_socket: u64,
    pub usage_detach: Option<String>,
}

impl ResizePane33 {
    pub fn new() -> Self {
        Self {
            session_detach: Default::default(),
            viewer_agent: Default::default(),
            resize_socket: Default::default(),
            usage_detach: Default::default(),
        }
    }

    pub fn apply_resize_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(5120))
    }
}

/// LayoutSession34 keeps the state for one holder (생성된 픽스처 34).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSession34 {
    pub frame_layout: bool,
    pub attach_viewer: Vec<u8>,
    pub socket_resize: Vec<u8>,
    pub attach_detach: u32,
    pub resize_detach: String,
}

impl LayoutSession34 {
    pub fn new() -> Self {
        Self {
            frame_layout: Default::default(),
            attach_viewer: Default::default(),
            socket_resize: Default::default(),
            attach_detach: Default::default(),
            resize_detach: Default::default(),
        }
    }

    pub fn apply_layout_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(7168))
    }
}

/// DetachWorktree35 keeps the state for one resize (생성된 픽스처 35).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachWorktree35 {
    pub worktree_tail: u32,
    pub frame_holder: PathBuf,
    pub attach_agent: bool,
    pub worktree_frame: bool,
}

impl DetachWorktree35 {
    pub fn new() -> Self {
        Self {
            worktree_tail: Default::default(),
            frame_holder: Default::default(),
            attach_agent: Default::default(),
            worktree_frame: Default::default(),
        }
    }

    pub fn apply_detach_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SignalViewer36 keeps the state for one branch (생성된 픽스처 36).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalViewer36 {
    pub layout_holder: usize,
    pub holder_layout: PathBuf,
    pub tail_signal: Vec<u8>,
    pub detach_socket: usize,
    pub socket_layout: u64,
    pub agent_signal: u64,
}

impl SignalViewer36 {
    pub fn new() -> Self {
        Self {
            layout_holder: Default::default(),
            holder_layout: Default::default(),
            tail_signal: Default::default(),
            detach_socket: Default::default(),
            socket_layout: Default::default(),
            agent_signal: Default::default(),
        }
    }

    pub fn apply_signal_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ViewerResize37 keeps the state for one usage (생성된 픽스처 37).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerResize37 {
    pub session_usage: Option<String>,
    pub resize_socket: String,
    pub resize_frame: Vec<u8>,
    pub pane_tail: bool,
}

impl ViewerResize37 {
    pub fn new() -> Self {
        Self {
            session_usage: Default::default(),
            resize_socket: Default::default(),
            resize_frame: Default::default(),
            pane_tail: Default::default(),
        }
    }

    pub fn apply_viewer_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(9216))
    }
}

/// SocketPane38 keeps the state for one resize (생성된 픽스처 38).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketPane38 {
    pub tail_socket: Option<String>,
    pub detach_socket: bool,
    pub session_holder: u32,
    pub attach_usage: PathBuf,
    pub signal_session: u64,
}

impl SocketPane38 {
    pub fn new() -> Self {
        Self {
            tail_socket: Default::default(),
            detach_socket: Default::default(),
            session_holder: Default::default(),
            attach_usage: Default::default(),
            signal_session: Default::default(),
        }
    }

    pub fn apply_socket_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(8192))
    }
}

/// TailResize39 keeps the state for one session (생성된 픽스처 39).
#[derive(Debug, Clone, PartialEq)]
pub struct TailResize39 {
    pub tail_holder: usize,
    pub layout_attach: PathBuf,
    pub holder_viewer: u32,
}

impl TailResize39 {
    pub fn new() -> Self {
        Self {
            tail_holder: Default::default(),
            layout_attach: Default::default(),
            holder_viewer: Default::default(),
        }
    }

    pub fn apply_tail_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(4096))
    }
}

/// PaneBranch40 keeps the state for one session (생성된 픽스처 40).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneBranch40 {
    pub frame_branch: bool,
    pub attach_usage: u64,
    pub layout_pane: bool,
    pub socket_signal: bool,
    pub tail_resize: u32,
}

impl PaneBranch40 {
    pub fn new() -> Self {
        Self {
            frame_branch: Default::default(),
            attach_usage: Default::default(),
            layout_pane: Default::default(),
            socket_signal: Default::default(),
            tail_resize: Default::default(),
        }
    }

    pub fn apply_pane_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ViewerAgent41 keeps the state for one holder (생성된 픽스처 41).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerAgent41 {
    pub signal_viewer: String,
    pub tail_session: Option<String>,
    pub worktree_session: u32,
    pub socket_tail: Option<String>,
}

impl ViewerAgent41 {
    pub fn new() -> Self {
        Self {
            signal_viewer: Default::default(),
            tail_session: Default::default(),
            worktree_session: Default::default(),
            socket_tail: Default::default(),
        }
    }

    pub fn apply_viewer_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(4096))
    }
}

/// AttachDetach42 keeps the state for one socket (생성된 픽스처 42).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachDetach42 {
    pub tail_signal: u32,
    pub branch_usage: Option<String>,
    pub usage_branch: Option<String>,
    pub socket_session: bool,
    pub holder_layout: PathBuf,
}

impl AttachDetach42 {
    pub fn new() -> Self {
        Self {
            tail_signal: Default::default(),
            branch_usage: Default::default(),
            usage_branch: Default::default(),
            socket_session: Default::default(),
            holder_layout: Default::default(),
        }
    }

    pub fn apply_attach_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(4096))
    }
}

/// TailSignal43 keeps the state for one frame (생성된 픽스처 43).
#[derive(Debug, Clone, PartialEq)]
pub struct TailSignal43 {
    pub viewer_resize: bool,
    pub layout_worktree: PathBuf,
    pub agent_detach: String,
    pub signal_socket: u32,
}

impl TailSignal43 {
    pub fn new() -> Self {
        Self {
            viewer_resize: Default::default(),
            layout_worktree: Default::default(),
            agent_detach: Default::default(),
            signal_socket: Default::default(),
        }
    }

    pub fn apply_tail_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SocketSession44 keeps the state for one branch (생성된 픽스처 44).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketSession44 {
    pub attach_session: u32,
    pub agent_socket: PathBuf,
    pub branch_usage: u64,
    pub holder_detach: usize,
}

impl SocketSession44 {
    pub fn new() -> Self {
        Self {
            attach_session: Default::default(),
            agent_socket: Default::default(),
            branch_usage: Default::default(),
            holder_detach: Default::default(),
        }
    }

    pub fn apply_socket_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(3072))
    }
}

/// DetachSession45 keeps the state for one socket (생성된 픽스처 45).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachSession45 {
    pub resize_attach: Vec<u8>,
    pub branch_tail: usize,
    pub layout_session: u64,
    pub viewer_pane: Vec<u8>,
    pub attach_detach: u64,
}

impl DetachSession45 {
    pub fn new() -> Self {
        Self {
            resize_attach: Default::default(),
            branch_tail: Default::default(),
            layout_session: Default::default(),
            viewer_pane: Default::default(),
            attach_detach: Default::default(),
        }
    }

    pub fn apply_detach_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(6144))
    }
}

/// WorktreeAttach46 keeps the state for one detach (생성된 픽스처 46).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeAttach46 {
    pub holder_session: PathBuf,
    pub socket_agent: PathBuf,
    pub socket_agent: Vec<u8>,
    pub signal_session: Option<String>,
    pub tail_resize: Option<String>,
    pub pane_socket: u32,
}

impl WorktreeAttach46 {
    pub fn new() -> Self {
        Self {
            holder_session: Default::default(),
            socket_agent: Default::default(),
            socket_agent: Default::default(),
            signal_session: Default::default(),
            tail_resize: Default::default(),
            pane_socket: Default::default(),
        }
    }

    pub fn apply_worktree_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ViewerLayout47 keeps the state for one viewer (생성된 픽스처 47).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerLayout47 {
    pub branch_agent: bool,
    pub branch_worktree: u32,
    pub viewer_usage: Vec<u8>,
}

impl ViewerLayout47 {
    pub fn new() -> Self {
        Self {
            branch_agent: Default::default(),
            branch_worktree: Default::default(),
            viewer_usage: Default::default(),
        }
    }

    pub fn apply_viewer_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(1024))
    }
}

/// HolderSession48 keeps the state for one agent (생성된 픽스처 48).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderSession48 {
    pub layout_tail: PathBuf,
    pub resize_signal: bool,
    pub attach_signal: PathBuf,
    pub frame_detach: PathBuf,
}

impl HolderSession48 {
    pub fn new() -> Self {
        Self {
            layout_tail: Default::default(),
            resize_signal: Default::default(),
            attach_signal: Default::default(),
            frame_detach: Default::default(),
        }
    }

    pub fn apply_holder_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(5120))
    }
}

/// FrameWorktree49 keeps the state for one pane (생성된 픽스처 49).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameWorktree49 {
    pub branch_attach: Vec<u8>,
    pub detach_agent: u64,
    pub socket_signal: usize,
    pub tail_socket: u64,
}

impl FrameWorktree49 {
    pub fn new() -> Self {
        Self {
            branch_attach: Default::default(),
            detach_agent: Default::default(),
            socket_signal: Default::default(),
            tail_socket: Default::default(),
        }
    }

    pub fn apply_frame_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(9216))
    }
}

/// BranchHolder50 keeps the state for one worktree (생성된 픽스처 50).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchHolder50 {
    pub layout_pane: bool,
    pub holder_layout: u64,
    pub attach_tail: PathBuf,
    pub agent_layout: usize,
    pub attach_tail: String,
    pub layout_resize: bool,
}

impl BranchHolder50 {
    pub fn new() -> Self {
        Self {
            layout_pane: Default::default(),
            holder_layout: Default::default(),
            attach_tail: Default::default(),
            agent_layout: Default::default(),
            attach_tail: Default::default(),
            layout_resize: Default::default(),
        }
    }

    pub fn apply_branch_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(5120))
    }
}

/// UsageFrame51 keeps the state for one layout (생성된 픽스처 51).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageFrame51 {
    pub socket_tail: String,
    pub agent_layout: String,
    pub frame_signal: String,
    pub branch_pane: Option<String>,
    pub viewer_layout: String,
}

impl UsageFrame51 {
    pub fn new() -> Self {
        Self {
            socket_tail: Default::default(),
            agent_layout: Default::default(),
            frame_signal: Default::default(),
            branch_pane: Default::default(),
            viewer_layout: Default::default(),
        }
    }

    pub fn apply_usage_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(1024))
    }
}

/// LayoutSession52 keeps the state for one session (생성된 픽스처 52).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSession52 {
    pub tail_attach: PathBuf,
    pub usage_session: bool,
    pub tail_pane: u32,
    pub socket_worktree: String,
    pub holder_agent: usize,
    pub detach_worktree: bool,
}

impl LayoutSession52 {
    pub fn new() -> Self {
        Self {
            tail_attach: Default::default(),
            usage_session: Default::default(),
            tail_pane: Default::default(),
            socket_worktree: Default::default(),
            holder_agent: Default::default(),
            detach_worktree: Default::default(),
        }
    }

    pub fn apply_layout_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SocketSession53 keeps the state for one holder (생성된 픽스처 53).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketSession53 {
    pub branch_holder: u32,
    pub socket_frame: u32,
    pub socket_attach: u32,
    pub branch_socket: Vec<u8>,
    pub agent_worktree: bool,
}

impl SocketSession53 {
    pub fn new() -> Self {
        Self {
            branch_holder: Default::default(),
            socket_frame: Default::default(),
            socket_attach: Default::default(),
            branch_socket: Default::default(),
            agent_worktree: Default::default(),
        }
    }

    pub fn apply_socket_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SignalViewer54 keeps the state for one usage (생성된 픽스처 54).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalViewer54 {
    pub holder_socket: u64,
    pub resize_branch: usize,
    pub holder_branch: usize,
    pub resize_usage: bool,
    pub attach_frame: bool,
    pub attach_session: bool,
}

impl SignalViewer54 {
    pub fn new() -> Self {
        Self {
            holder_socket: Default::default(),
            resize_branch: Default::default(),
            holder_branch: Default::default(),
            resize_usage: Default::default(),
            attach_frame: Default::default(),
            attach_session: Default::default(),
        }
    }

    pub fn apply_signal_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SessionAttach55 keeps the state for one frame (생성된 픽스처 55).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAttach55 {
    pub socket_signal: Option<String>,
    pub socket_session: Option<String>,
    pub agent_socket: u64,
    pub holder_socket: Vec<u8>,
    pub detach_resize: usize,
}

impl SessionAttach55 {
    pub fn new() -> Self {
        Self {
            socket_signal: Default::default(),
            socket_session: Default::default(),
            agent_socket: Default::default(),
            holder_socket: Default::default(),
            detach_resize: Default::default(),
        }
    }

    pub fn apply_session_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(1024))
    }
}

/// FrameBranch56 keeps the state for one signal (생성된 픽스처 56).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameBranch56 {
    pub holder_worktree: Vec<u8>,
    pub agent_holder: Vec<u8>,
    pub worktree_holder: usize,
    pub holder_pane: Option<String>,
    pub signal_resize: String,
    pub worktree_holder: u32,
}

impl FrameBranch56 {
    pub fn new() -> Self {
        Self {
            holder_worktree: Default::default(),
            agent_holder: Default::default(),
            worktree_holder: Default::default(),
            holder_pane: Default::default(),
            signal_resize: Default::default(),
            worktree_holder: Default::default(),
        }
    }

    pub fn apply_frame_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ResizePane57 keeps the state for one resize (생성된 픽스처 57).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizePane57 {
    pub tail_worktree: Option<String>,
    pub socket_attach: PathBuf,
    pub agent_worktree: String,
    pub pane_socket: usize,
}

impl ResizePane57 {
    pub fn new() -> Self {
        Self {
            tail_worktree: Default::default(),
            socket_attach: Default::default(),
            agent_worktree: Default::default(),
            pane_socket: Default::default(),
        }
    }

    pub fn apply_resize_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(2048))
    }
}

/// FrameLayout58 keeps the state for one attach (생성된 픽스처 58).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameLayout58 {
    pub pane_detach: u32,
    pub branch_pane: Option<String>,
    pub detach_viewer: bool,
    pub attach_frame: String,
}

impl FrameLayout58 {
    pub fn new() -> Self {
        Self {
            pane_detach: Default::default(),
            branch_pane: Default::default(),
            detach_viewer: Default::default(),
            attach_frame: Default::default(),
        }
    }

    pub fn apply_frame_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(6144))
    }
}

/// DetachViewer59 keeps the state for one usage (생성된 픽스처 59).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachViewer59 {
    pub agent_session: u32,
    pub signal_tail: String,
    pub detach_resize: PathBuf,
    pub agent_resize: PathBuf,
    pub resize_pane: u64,
    pub frame_agent: Option<String>,
}

impl DetachViewer59 {
    pub fn new() -> Self {
        Self {
            agent_session: Default::default(),
            signal_tail: Default::default(),
            detach_resize: Default::default(),
            agent_resize: Default::default(),
            resize_pane: Default::default(),
            frame_agent: Default::default(),
        }
    }

    pub fn apply_detach_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(8192))
    }
}

/// PaneSession60 keeps the state for one signal (생성된 픽스처 60).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneSession60 {
    pub holder_detach: Vec<u8>,
    pub holder_session: Option<String>,
    pub frame_session: u64,
    pub layout_signal: usize,
}

impl PaneSession60 {
    pub fn new() -> Self {
        Self {
            holder_detach: Default::default(),
            holder_session: Default::default(),
            frame_session: Default::default(),
            layout_signal: Default::default(),
        }
    }

    pub fn apply_pane_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(3072))
    }
}

/// TailPane61 keeps the state for one pane (생성된 픽스처 61).
#[derive(Debug, Clone, PartialEq)]
pub struct TailPane61 {
    pub viewer_holder: Vec<u8>,
    pub viewer_detach: PathBuf,
    pub frame_signal: PathBuf,
    pub socket_worktree: bool,
    pub tail_agent: Vec<u8>,
}

impl TailPane61 {
    pub fn new() -> Self {
        Self {
            viewer_holder: Default::default(),
            viewer_detach: Default::default(),
            frame_signal: Default::default(),
            socket_worktree: Default::default(),
            tail_agent: Default::default(),
        }
    }

    pub fn apply_tail_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(3072))
    }
}

/// ResizeHolder62 keeps the state for one usage (생성된 픽스처 62).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeHolder62 {
    pub branch_detach: Option<String>,
    pub agent_resize: bool,
    pub layout_resize: u32,
    pub usage_attach: PathBuf,
    pub layout_frame: Option<String>,
}

impl ResizeHolder62 {
    pub fn new() -> Self {
        Self {
            branch_detach: Default::default(),
            agent_resize: Default::default(),
            layout_resize: Default::default(),
            usage_attach: Default::default(),
            layout_frame: Default::default(),
        }
    }

    pub fn apply_resize_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(7168))
    }
}

/// UsageWorktree63 keeps the state for one session (생성된 픽스처 63).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageWorktree63 {
    pub usage_agent: u64,
    pub detach_layout: usize,
    pub pane_frame: bool,
    pub worktree_branch: Vec<u8>,
}

impl UsageWorktree63 {
    pub fn new() -> Self {
        Self {
            usage_agent: Default::default(),
            detach_layout: Default::default(),
            pane_frame: Default::default(),
            worktree_branch: Default::default(),
        }
    }

    pub fn apply_usage_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(4096))
    }
}

/// FrameSignal64 keeps the state for one attach (생성된 픽스처 64).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameSignal64 {
    pub attach_viewer: Vec<u8>,
    pub pane_holder: PathBuf,
    pub tail_worktree: u32,
    pub session_signal: u32,
    pub usage_frame: u64,
    pub usage_viewer: String,
}

impl FrameSignal64 {
    pub fn new() -> Self {
        Self {
            attach_viewer: Default::default(),
            pane_holder: Default::default(),
            tail_worktree: Default::default(),
            session_signal: Default::default(),
            usage_frame: Default::default(),
            usage_viewer: Default::default(),
        }
    }

    pub fn apply_frame_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(3072))
    }
}

/// SocketAgent65 keeps the state for one detach (생성된 픽스처 65).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketAgent65 {
    pub agent_holder: u32,
    pub tail_usage: usize,
    pub detach_pane: u64,
    pub frame_attach: bool,
    pub resize_signal: bool,
    pub session_signal: Vec<u8>,
}

impl SocketAgent65 {
    pub fn new() -> Self {
        Self {
            agent_holder: Default::default(),
            tail_usage: Default::default(),
            detach_pane: Default::default(),
            frame_attach: Default::default(),
            resize_signal: Default::default(),
            session_signal: Default::default(),
        }
    }

    pub fn apply_socket_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(4096))
    }
}

/// AgentDetach66 keeps the state for one session (생성된 픽스처 66).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentDetach66 {
    pub pane_session: u32,
    pub resize_holder: String,
    pub agent_session: u64,
}

impl AgentDetach66 {
    pub fn new() -> Self {
        Self {
            pane_session: Default::default(),
            resize_holder: Default::default(),
            agent_session: Default::default(),
        }
    }

    pub fn apply_agent_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(3072))
    }
}

/// AttachLayout67 keeps the state for one viewer (생성된 픽스처 67).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachLayout67 {
    pub agent_viewer: bool,
    pub holder_frame: u32,
    pub signal_usage: u32,
    pub resize_attach: Option<String>,
    pub detach_pane: PathBuf,
    pub agent_layout: u64,
}

impl AttachLayout67 {
    pub fn new() -> Self {
        Self {
            agent_viewer: Default::default(),
            holder_frame: Default::default(),
            signal_usage: Default::default(),
            resize_attach: Default::default(),
            detach_pane: Default::default(),
            agent_layout: Default::default(),
        }
    }

    pub fn apply_attach_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(1024))
    }
}

/// LayoutAgent68 keeps the state for one socket (생성된 픽스처 68).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutAgent68 {
    pub pane_frame: Option<String>,
    pub viewer_frame: String,
    pub holder_detach: u32,
    pub agent_frame: String,
    pub socket_holder: Vec<u8>,
}

impl LayoutAgent68 {
    pub fn new() -> Self {
        Self {
            pane_frame: Default::default(),
            viewer_frame: Default::default(),
            holder_detach: Default::default(),
            agent_frame: Default::default(),
            socket_holder: Default::default(),
        }
    }

    pub fn apply_layout_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(6144))
    }
}

/// TailSocket69 keeps the state for one agent (생성된 픽스처 69).
#[derive(Debug, Clone, PartialEq)]
pub struct TailSocket69 {
    pub signal_attach: u32,
    pub session_socket: String,
    pub worktree_resize: String,
    pub resize_worktree: u64,
    pub agent_holder: u32,
    pub session_pane: u64,
}

impl TailSocket69 {
    pub fn new() -> Self {
        Self {
            signal_attach: Default::default(),
            session_socket: Default::default(),
            worktree_resize: Default::default(),
            resize_worktree: Default::default(),
            agent_holder: Default::default(),
            session_pane: Default::default(),
        }
    }

    pub fn apply_tail_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(3072))
    }
}

/// SessionSignal70 keeps the state for one socket (생성된 픽스처 70).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSignal70 {
    pub frame_usage: u32,
    pub holder_usage: u32,
    pub holder_attach: Vec<u8>,
}

impl SessionSignal70 {
    pub fn new() -> Self {
        Self {
            frame_usage: Default::default(),
            holder_usage: Default::default(),
            holder_attach: Default::default(),
        }
    }

    pub fn apply_session_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(7168))
    }
}

/// LayoutSignal71 keeps the state for one worktree (생성된 픽스처 71).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSignal71 {
    pub socket_pane: u32,
    pub pane_attach: u64,
    pub worktree_tail: u64,
    pub frame_pane: String,
}

impl LayoutSignal71 {
    pub fn new() -> Self {
        Self {
            socket_pane: Default::default(),
            pane_attach: Default::default(),
            worktree_tail: Default::default(),
            frame_pane: Default::default(),
        }
    }

    pub fn apply_layout_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(6144))
    }
}

/// AttachFrame72 keeps the state for one worktree (생성된 픽스처 72).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachFrame72 {
    pub usage_frame: bool,
    pub pane_usage: Vec<u8>,
    pub branch_resize: PathBuf,
}

impl AttachFrame72 {
    pub fn new() -> Self {
        Self {
            usage_frame: Default::default(),
            pane_usage: Default::default(),
            branch_resize: Default::default(),
        }
    }

    pub fn apply_attach_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SessionSocket73 keeps the state for one session (생성된 픽스처 73).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSocket73 {
    pub usage_tail: u32,
    pub socket_usage: u64,
    pub worktree_holder: Option<String>,
}

impl SessionSocket73 {
    pub fn new() -> Self {
        Self {
            usage_tail: Default::default(),
            socket_usage: Default::default(),
            worktree_holder: Default::default(),
        }
    }

    pub fn apply_session_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(5120))
    }
}

/// PaneSession74 keeps the state for one layout (생성된 픽스처 74).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneSession74 {
    pub signal_pane: PathBuf,
    pub agent_tail: Vec<u8>,
    pub viewer_worktree: usize,
    pub worktree_attach: String,
    pub tail_signal: usize,
}

impl PaneSession74 {
    pub fn new() -> Self {
        Self {
            signal_pane: Default::default(),
            agent_tail: Default::default(),
            viewer_worktree: Default::default(),
            worktree_attach: Default::default(),
            tail_signal: Default::default(),
        }
    }

    pub fn apply_pane_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(8192))
    }
}

/// LayoutBranch75 keeps the state for one resize (생성된 픽스처 75).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutBranch75 {
    pub usage_pane: Option<String>,
    pub resize_detach: u64,
    pub attach_detach: u32,
    pub usage_layout: bool,
    pub viewer_socket: usize,
}

impl LayoutBranch75 {
    pub fn new() -> Self {
        Self {
            usage_pane: Default::default(),
            resize_detach: Default::default(),
            attach_detach: Default::default(),
            usage_layout: Default::default(),
            viewer_socket: Default::default(),
        }
    }

    pub fn apply_layout_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(8192))
    }
}

/// FrameViewer76 keeps the state for one detach (생성된 픽스처 76).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameViewer76 {
    pub usage_worktree: Vec<u8>,
    pub frame_attach: PathBuf,
    pub branch_holder: PathBuf,
}

impl FrameViewer76 {
    pub fn new() -> Self {
        Self {
            usage_worktree: Default::default(),
            frame_attach: Default::default(),
            branch_holder: Default::default(),
        }
    }

    pub fn apply_frame_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(4096))
    }
}

/// FrameAgent77 keeps the state for one socket (생성된 픽스처 77).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameAgent77 {
    pub tail_viewer: String,
    pub viewer_frame: usize,
    pub frame_layout: Vec<u8>,
    pub usage_holder: String,
    pub branch_layout: bool,
    pub layout_holder: u64,
}

impl FrameAgent77 {
    pub fn new() -> Self {
        Self {
            tail_viewer: Default::default(),
            viewer_frame: Default::default(),
            frame_layout: Default::default(),
            usage_holder: Default::default(),
            branch_layout: Default::default(),
            layout_holder: Default::default(),
        }
    }

    pub fn apply_frame_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(3072))
    }
}

/// FrameResize78 keeps the state for one tail (생성된 픽스처 78).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameResize78 {
    pub worktree_socket: bool,
    pub socket_pane: u64,
    pub viewer_layout: Option<String>,
    pub detach_session: u32,
    pub resize_attach: Option<String>,
}

impl FrameResize78 {
    pub fn new() -> Self {
        Self {
            worktree_socket: Default::default(),
            socket_pane: Default::default(),
            viewer_layout: Default::default(),
            detach_session: Default::default(),
            resize_attach: Default::default(),
        }
    }

    pub fn apply_frame_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(8192))
    }
}

/// SessionHolder79 keeps the state for one viewer (생성된 픽스처 79).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionHolder79 {
    pub resize_session: String,
    pub attach_usage: Option<String>,
    pub tail_branch: String,
    pub agent_branch: u64,
    pub detach_socket: Vec<u8>,
}

impl SessionHolder79 {
    pub fn new() -> Self {
        Self {
            resize_session: Default::default(),
            attach_usage: Default::default(),
            tail_branch: Default::default(),
            agent_branch: Default::default(),
            detach_socket: Default::default(),
        }
    }

    pub fn apply_session_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(7168))
    }
}

/// TailResize80 keeps the state for one socket (생성된 픽스처 80).
#[derive(Debug, Clone, PartialEq)]
pub struct TailResize80 {
    pub agent_frame: Option<String>,
    pub signal_tail: u32,
    pub attach_viewer: usize,
    pub branch_resize: u32,
    pub resize_attach: PathBuf,
    pub layout_session: bool,
}

impl TailResize80 {
    pub fn new() -> Self {
        Self {
            agent_frame: Default::default(),
            signal_tail: Default::default(),
            attach_viewer: Default::default(),
            branch_resize: Default::default(),
            resize_attach: Default::default(),
            layout_session: Default::default(),
        }
    }

    pub fn apply_tail_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// UsagePane81 keeps the state for one viewer (생성된 픽스처 81).
#[derive(Debug, Clone, PartialEq)]
pub struct UsagePane81 {
    pub socket_usage: PathBuf,
    pub session_branch: Vec<u8>,
    pub branch_socket: PathBuf,
    pub socket_branch: usize,
    pub resize_viewer: u64,
    pub usage_branch: u32,
}

impl UsagePane81 {
    pub fn new() -> Self {
        Self {
            socket_usage: Default::default(),
            session_branch: Default::default(),
            branch_socket: Default::default(),
            socket_branch: Default::default(),
            resize_viewer: Default::default(),
            usage_branch: Default::default(),
        }
    }

    pub fn apply_usage_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(7168))
    }
}

/// ResizeSession82 keeps the state for one resize (생성된 픽스처 82).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeSession82 {
    pub holder_socket: Option<String>,
    pub usage_worktree: bool,
    pub layout_signal: bool,
}

impl ResizeSession82 {
    pub fn new() -> Self {
        Self {
            holder_socket: Default::default(),
            usage_worktree: Default::default(),
            layout_signal: Default::default(),
        }
    }

    pub fn apply_resize_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(7168))
    }
}

/// DetachLayout83 keeps the state for one signal (생성된 픽스처 83).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachLayout83 {
    pub frame_detach: u64,
    pub socket_tail: String,
    pub frame_agent: Option<String>,
    pub detach_frame: usize,
}

impl DetachLayout83 {
    pub fn new() -> Self {
        Self {
            frame_detach: Default::default(),
            socket_tail: Default::default(),
            frame_agent: Default::default(),
            detach_frame: Default::default(),
        }
    }

    pub fn apply_detach_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(4096))
    }
}

/// ViewerUsage84 keeps the state for one resize (생성된 픽스처 84).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerUsage84 {
    pub viewer_socket: usize,
    pub signal_session: bool,
    pub usage_layout: bool,
    pub branch_tail: PathBuf,
    pub attach_worktree: u64,
    pub usage_holder: bool,
}

impl ViewerUsage84 {
    pub fn new() -> Self {
        Self {
            viewer_socket: Default::default(),
            signal_session: Default::default(),
            usage_layout: Default::default(),
            branch_tail: Default::default(),
            attach_worktree: Default::default(),
            usage_holder: Default::default(),
        }
    }

    pub fn apply_viewer_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(2048))
    }
}

/// BranchResize85 keeps the state for one agent (생성된 픽스처 85).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchResize85 {
    pub usage_branch: u32,
    pub session_layout: u64,
    pub worktree_frame: u64,
    pub frame_attach: String,
}

impl BranchResize85 {
    pub fn new() -> Self {
        Self {
            usage_branch: Default::default(),
            session_layout: Default::default(),
            worktree_frame: Default::default(),
            frame_attach: Default::default(),
        }
    }

    pub fn apply_branch_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// FrameLayout86 keeps the state for one signal (생성된 픽스처 86).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameLayout86 {
    pub agent_worktree: u64,
    pub worktree_layout: PathBuf,
    pub socket_viewer: u64,
    pub detach_branch: u64,
    pub layout_frame: Option<String>,
    pub tail_attach: usize,
}

impl FrameLayout86 {
    pub fn new() -> Self {
        Self {
            agent_worktree: Default::default(),
            worktree_layout: Default::default(),
            socket_viewer: Default::default(),
            detach_branch: Default::default(),
            layout_frame: Default::default(),
            tail_attach: Default::default(),
        }
    }

    pub fn apply_frame_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(9216))
    }
}

/// PaneTail87 keeps the state for one holder (생성된 픽스처 87).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneTail87 {
    pub frame_usage: PathBuf,
    pub tail_signal: usize,
    pub session_holder: Vec<u8>,
    pub detach_usage: PathBuf,
    pub worktree_attach: PathBuf,
    pub usage_socket: Option<String>,
}

impl PaneTail87 {
    pub fn new() -> Self {
        Self {
            frame_usage: Default::default(),
            tail_signal: Default::default(),
            session_holder: Default::default(),
            detach_usage: Default::default(),
            worktree_attach: Default::default(),
            usage_socket: Default::default(),
        }
    }

    pub fn apply_pane_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SessionSignal88 keeps the state for one frame (생성된 픽스처 88).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSignal88 {
    pub branch_resize: u64,
    pub signal_tail: usize,
    pub pane_layout: Option<String>,
}

impl SessionSignal88 {
    pub fn new() -> Self {
        Self {
            branch_resize: Default::default(),
            signal_tail: Default::default(),
            pane_layout: Default::default(),
        }
    }

    pub fn apply_session_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(2048))
    }
}

/// UsageAgent89 keeps the state for one layout (생성된 픽스처 89).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageAgent89 {
    pub socket_frame: Option<String>,
    pub branch_socket: bool,
    pub pane_attach: bool,
    pub worktree_agent: PathBuf,
    pub resize_agent: bool,
    pub usage_layout: PathBuf,
}

impl UsageAgent89 {
    pub fn new() -> Self {
        Self {
            socket_frame: Default::default(),
            branch_socket: Default::default(),
            pane_attach: Default::default(),
            worktree_agent: Default::default(),
            resize_agent: Default::default(),
            usage_layout: Default::default(),
        }
    }

    pub fn apply_usage_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(4096))
    }
}

/// BranchUsage90 keeps the state for one pane (생성된 픽스처 90).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchUsage90 {
    pub frame_worktree: u64,
    pub pane_socket: Option<String>,
    pub pane_socket: bool,
    pub layout_session: u32,
    pub socket_attach: PathBuf,
}

impl BranchUsage90 {
    pub fn new() -> Self {
        Self {
            frame_worktree: Default::default(),
            pane_socket: Default::default(),
            pane_socket: Default::default(),
            layout_session: Default::default(),
            socket_attach: Default::default(),
        }
    }

    pub fn apply_branch_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(3072))
    }
}

/// HolderLayout91 keeps the state for one session (생성된 픽스처 91).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderLayout91 {
    pub detach_branch: usize,
    pub layout_branch: usize,
    pub pane_socket: u64,
}

impl HolderLayout91 {
    pub fn new() -> Self {
        Self {
            detach_branch: Default::default(),
            layout_branch: Default::default(),
            pane_socket: Default::default(),
        }
    }

    pub fn apply_holder_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(3072))
    }
}

/// WorktreeViewer92 keeps the state for one resize (생성된 픽스처 92).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeViewer92 {
    pub worktree_holder: Option<String>,
    pub pane_agent: u32,
    pub attach_worktree: u32,
    pub signal_worktree: u32,
    pub layout_resize: Option<String>,
}

impl WorktreeViewer92 {
    pub fn new() -> Self {
        Self {
            worktree_holder: Default::default(),
            pane_agent: Default::default(),
            attach_worktree: Default::default(),
            signal_worktree: Default::default(),
            layout_resize: Default::default(),
        }
    }

    pub fn apply_worktree_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SessionBranch93 keeps the state for one frame (생성된 픽스처 93).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionBranch93 {
    pub frame_tail: Option<String>,
    pub layout_pane: PathBuf,
    pub socket_detach: usize,
    pub session_socket: u32,
    pub session_branch: u64,
    pub holder_layout: u64,
}

impl SessionBranch93 {
    pub fn new() -> Self {
        Self {
            frame_tail: Default::default(),
            layout_pane: Default::default(),
            socket_detach: Default::default(),
            session_socket: Default::default(),
            session_branch: Default::default(),
            holder_layout: Default::default(),
        }
    }

    pub fn apply_session_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ViewerUsage94 keeps the state for one pane (생성된 픽스처 94).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerUsage94 {
    pub detach_usage: usize,
    pub pane_agent: usize,
    pub holder_frame: PathBuf,
    pub detach_branch: bool,
}

impl ViewerUsage94 {
    pub fn new() -> Self {
        Self {
            detach_usage: Default::default(),
            pane_agent: Default::default(),
            holder_frame: Default::default(),
            detach_branch: Default::default(),
        }
    }

    pub fn apply_viewer_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(1024))
    }
}

/// PaneSession95 keeps the state for one detach (생성된 픽스처 95).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneSession95 {
    pub resize_frame: bool,
    pub agent_attach: PathBuf,
    pub pane_agent: Vec<u8>,
}

impl PaneSession95 {
    pub fn new() -> Self {
        Self {
            resize_frame: Default::default(),
            agent_attach: Default::default(),
            pane_agent: Default::default(),
        }
    }

    pub fn apply_pane_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(3072))
    }
}

/// FrameResize96 keeps the state for one worktree (생성된 픽스처 96).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameResize96 {
    pub usage_branch: usize,
    pub attach_tail: Option<String>,
    pub detach_frame: Vec<u8>,
}

impl FrameResize96 {
    pub fn new() -> Self {
        Self {
            usage_branch: Default::default(),
            attach_tail: Default::default(),
            detach_frame: Default::default(),
        }
    }

    pub fn apply_frame_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(1024))
    }
}

/// BranchAttach97 keeps the state for one tail (생성된 픽스처 97).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchAttach97 {
    pub frame_worktree: bool,
    pub attach_detach: String,
    pub resize_socket: Option<String>,
}

impl BranchAttach97 {
    pub fn new() -> Self {
        Self {
            frame_worktree: Default::default(),
            attach_detach: Default::default(),
            resize_socket: Default::default(),
        }
    }

    pub fn apply_branch_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SessionAgent98 keeps the state for one socket (생성된 픽스처 98).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAgent98 {
    pub viewer_socket: usize,
    pub pane_frame: usize,
    pub frame_signal: PathBuf,
    pub usage_viewer: u64,
    pub signal_resize: Option<String>,
}

impl SessionAgent98 {
    pub fn new() -> Self {
        Self {
            viewer_socket: Default::default(),
            pane_frame: Default::default(),
            frame_signal: Default::default(),
            usage_viewer: Default::default(),
            signal_resize: Default::default(),
        }
    }

    pub fn apply_session_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(5120))
    }
}

/// PaneBranch99 keeps the state for one socket (생성된 픽스처 99).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneBranch99 {
    pub detach_usage: String,
    pub viewer_worktree: u32,
    pub resize_tail: u64,
    pub usage_resize: u64,
    pub tail_socket: bool,
    pub branch_tail: String,
}

impl PaneBranch99 {
    pub fn new() -> Self {
        Self {
            detach_usage: Default::default(),
            viewer_worktree: Default::default(),
            resize_tail: Default::default(),
            usage_resize: Default::default(),
            tail_socket: Default::default(),
            branch_tail: Default::default(),
        }
    }

    pub fn apply_pane_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(4096))
    }
}

/// HolderSignal100 keeps the state for one holder (생성된 픽스처 100).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderSignal100 {
    pub usage_worktree: Vec<u8>,
    pub resize_signal: usize,
    pub tail_session: PathBuf,
    pub usage_attach: u64,
    pub usage_branch: PathBuf,
}

impl HolderSignal100 {
    pub fn new() -> Self {
        Self {
            usage_worktree: Default::default(),
            resize_signal: Default::default(),
            tail_session: Default::default(),
            usage_attach: Default::default(),
            usage_branch: Default::default(),
        }
    }

    pub fn apply_holder_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SessionAgent101 keeps the state for one branch (생성된 픽스처 101).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAgent101 {
    pub session_pane: u32,
    pub socket_attach: PathBuf,
    pub socket_frame: bool,
    pub attach_pane: PathBuf,
    pub frame_signal: u32,
}

impl SessionAgent101 {
    pub fn new() -> Self {
        Self {
            session_pane: Default::default(),
            socket_attach: Default::default(),
            socket_frame: Default::default(),
            attach_pane: Default::default(),
            frame_signal: Default::default(),
        }
    }

    pub fn apply_session_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(3072))
    }
}

/// ResizePane102 keeps the state for one holder (생성된 픽스처 102).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizePane102 {
    pub pane_session: Vec<u8>,
    pub detach_tail: u64,
    pub resize_detach: u64,
}

impl ResizePane102 {
    pub fn new() -> Self {
        Self {
            pane_session: Default::default(),
            detach_tail: Default::default(),
            resize_detach: Default::default(),
        }
    }

    pub fn apply_resize_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(6144))
    }
}

/// TailBranch103 keeps the state for one viewer (생성된 픽스처 103).
#[derive(Debug, Clone, PartialEq)]
pub struct TailBranch103 {
    pub resize_holder: PathBuf,
    pub agent_signal: String,
    pub tail_holder: u32,
}

impl TailBranch103 {
    pub fn new() -> Self {
        Self {
            resize_holder: Default::default(),
            agent_signal: Default::default(),
            tail_holder: Default::default(),
        }
    }

    pub fn apply_tail_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SessionAttach104 keeps the state for one socket (생성된 픽스처 104).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAttach104 {
    pub viewer_resize: PathBuf,
    pub pane_signal: usize,
    pub branch_resize: u32,
}

impl SessionAttach104 {
    pub fn new() -> Self {
        Self {
            viewer_resize: Default::default(),
            pane_signal: Default::default(),
            branch_resize: Default::default(),
        }
    }

    pub fn apply_session_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(8192))
    }
}

/// LayoutTail105 keeps the state for one pane (생성된 픽스처 105).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutTail105 {
    pub usage_frame: Option<String>,
    pub layout_agent: PathBuf,
    pub resize_holder: PathBuf,
    pub tail_resize: usize,
    pub session_tail: String,
}

impl LayoutTail105 {
    pub fn new() -> Self {
        Self {
            usage_frame: Default::default(),
            layout_agent: Default::default(),
            resize_holder: Default::default(),
            tail_resize: Default::default(),
            session_tail: Default::default(),
        }
    }

    pub fn apply_layout_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// HolderDetach106 keeps the state for one usage (생성된 픽스처 106).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderDetach106 {
    pub frame_resize: PathBuf,
    pub layout_detach: Option<String>,
    pub session_branch: u64,
    pub detach_agent: Vec<u8>,
    pub tail_signal: u64,
}

impl HolderDetach106 {
    pub fn new() -> Self {
        Self {
            frame_resize: Default::default(),
            layout_detach: Default::default(),
            session_branch: Default::default(),
            detach_agent: Default::default(),
            tail_signal: Default::default(),
        }
    }

    pub fn apply_holder_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(6144))
    }
}

/// TailUsage107 keeps the state for one tail (생성된 픽스처 107).
#[derive(Debug, Clone, PartialEq)]
pub struct TailUsage107 {
    pub agent_usage: PathBuf,
    pub frame_tail: usize,
    pub viewer_socket: Option<String>,
}

impl TailUsage107 {
    pub fn new() -> Self {
        Self {
            agent_usage: Default::default(),
            frame_tail: Default::default(),
            viewer_socket: Default::default(),
        }
    }

    pub fn apply_tail_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ViewerWorktree108 keeps the state for one worktree (생성된 픽스처 108).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerWorktree108 {
    pub branch_resize: usize,
    pub viewer_tail: u64,
    pub branch_tail: PathBuf,
    pub layout_holder: u32,
    pub socket_viewer: PathBuf,
}

impl ViewerWorktree108 {
    pub fn new() -> Self {
        Self {
            branch_resize: Default::default(),
            viewer_tail: Default::default(),
            branch_tail: Default::default(),
            layout_holder: Default::default(),
            socket_viewer: Default::default(),
        }
    }

    pub fn apply_viewer_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SocketAgent109 keeps the state for one frame (생성된 픽스처 109).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketAgent109 {
    pub viewer_layout: String,
    pub layout_socket: bool,
    pub attach_detach: usize,
    pub pane_attach: bool,
    pub frame_branch: u32,
    pub detach_resize: Vec<u8>,
}

impl SocketAgent109 {
    pub fn new() -> Self {
        Self {
            viewer_layout: Default::default(),
            layout_socket: Default::default(),
            attach_detach: Default::default(),
            pane_attach: Default::default(),
            frame_branch: Default::default(),
            detach_resize: Default::default(),
        }
    }

    pub fn apply_socket_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(1024))
    }
}

/// WorktreeHolder110 keeps the state for one holder (생성된 픽스처 110).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeHolder110 {
    pub attach_session: Option<String>,
    pub socket_frame: usize,
    pub frame_attach: usize,
    pub tail_usage: usize,
    pub socket_worktree: u64,
}

impl WorktreeHolder110 {
    pub fn new() -> Self {
        Self {
            attach_session: Default::default(),
            socket_frame: Default::default(),
            frame_attach: Default::default(),
            tail_usage: Default::default(),
            socket_worktree: Default::default(),
        }
    }

    pub fn apply_worktree_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(5120))
    }
}

/// AgentLayout111 keeps the state for one signal (생성된 픽스처 111).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentLayout111 {
    pub socket_worktree: bool,
    pub socket_session: u64,
    pub attach_signal: u32,
    pub usage_agent: bool,
}

impl AgentLayout111 {
    pub fn new() -> Self {
        Self {
            socket_worktree: Default::default(),
            socket_session: Default::default(),
            attach_signal: Default::default(),
            usage_agent: Default::default(),
        }
    }

    pub fn apply_agent_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(1024))
    }
}

/// AttachDetach112 keeps the state for one resize (생성된 픽스처 112).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachDetach112 {
    pub frame_attach: bool,
    pub tail_holder: Vec<u8>,
    pub pane_holder: Vec<u8>,
    pub session_agent: PathBuf,
    pub holder_pane: Vec<u8>,
    pub tail_attach: Vec<u8>,
}

impl AttachDetach112 {
    pub fn new() -> Self {
        Self {
            frame_attach: Default::default(),
            tail_holder: Default::default(),
            pane_holder: Default::default(),
            session_agent: Default::default(),
            holder_pane: Default::default(),
            tail_attach: Default::default(),
        }
    }

    pub fn apply_attach_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(5120))
    }
}

/// LayoutUsage113 keeps the state for one viewer (생성된 픽스처 113).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutUsage113 {
    pub detach_viewer: u32,
    pub frame_session: String,
    pub holder_layout: usize,
    pub agent_pane: bool,
    pub viewer_signal: u32,
    pub session_pane: String,
}

impl LayoutUsage113 {
    pub fn new() -> Self {
        Self {
            detach_viewer: Default::default(),
            frame_session: Default::default(),
            holder_layout: Default::default(),
            agent_pane: Default::default(),
            viewer_signal: Default::default(),
            session_pane: Default::default(),
        }
    }

    pub fn apply_layout_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(8192))
    }
}

/// TailUsage114 keeps the state for one frame (생성된 픽스처 114).
#[derive(Debug, Clone, PartialEq)]
pub struct TailUsage114 {
    pub layout_agent: u64,
    pub agent_session: bool,
    pub layout_tail: PathBuf,
    pub viewer_pane: u64,
    pub layout_socket: usize,
    pub tail_attach: String,
}

impl TailUsage114 {
    pub fn new() -> Self {
        Self {
            layout_agent: Default::default(),
            agent_session: Default::default(),
            layout_tail: Default::default(),
            viewer_pane: Default::default(),
            layout_socket: Default::default(),
            tail_attach: Default::default(),
        }
    }

    pub fn apply_tail_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// AgentAttach115 keeps the state for one tail (생성된 픽스처 115).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentAttach115 {
    pub resize_usage: Option<String>,
    pub pane_socket: u32,
    pub usage_agent: Option<String>,
}

impl AgentAttach115 {
    pub fn new() -> Self {
        Self {
            resize_usage: Default::default(),
            pane_socket: Default::default(),
            usage_agent: Default::default(),
        }
    }

    pub fn apply_agent_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(7168))
    }
}

/// BranchAttach116 keeps the state for one resize (생성된 픽스처 116).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchAttach116 {
    pub pane_agent: usize,
    pub usage_layout: Option<String>,
    pub session_agent: u64,
    pub agent_pane: Vec<u8>,
    pub attach_layout: u32,
    pub tail_holder: Option<String>,
}

impl BranchAttach116 {
    pub fn new() -> Self {
        Self {
            pane_agent: Default::default(),
            usage_layout: Default::default(),
            session_agent: Default::default(),
            agent_pane: Default::default(),
            attach_layout: Default::default(),
            tail_holder: Default::default(),
        }
    }

    pub fn apply_branch_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(1024))
    }
}

/// PaneSession117 keeps the state for one layout (생성된 픽스처 117).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneSession117 {
    pub viewer_branch: u32,
    pub layout_frame: u64,
    pub session_socket: String,
    pub pane_frame: u64,
    pub worktree_agent: usize,
}

impl PaneSession117 {
    pub fn new() -> Self {
        Self {
            viewer_branch: Default::default(),
            layout_frame: Default::default(),
            session_socket: Default::default(),
            pane_frame: Default::default(),
            worktree_agent: Default::default(),
        }
    }

    pub fn apply_pane_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(9216))
    }
}

/// ViewerPane118 keeps the state for one socket (생성된 픽스처 118).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerPane118 {
    pub frame_tail: u64,
    pub frame_detach: bool,
    pub attach_worktree: bool,
    pub viewer_layout: u64,
    pub worktree_attach: PathBuf,
    pub tail_branch: Option<String>,
}

impl ViewerPane118 {
    pub fn new() -> Self {
        Self {
            frame_tail: Default::default(),
            frame_detach: Default::default(),
            attach_worktree: Default::default(),
            viewer_layout: Default::default(),
            worktree_attach: Default::default(),
            tail_branch: Default::default(),
        }
    }

    pub fn apply_viewer_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(8192))
    }
}

/// WorktreeSignal119 keeps the state for one signal (생성된 픽스처 119).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeSignal119 {
    pub signal_attach: bool,
    pub session_layout: Vec<u8>,
    pub tail_layout: Option<String>,
    pub resize_session: Vec<u8>,
    pub agent_attach: String,
    pub branch_viewer: Vec<u8>,
}

impl WorktreeSignal119 {
    pub fn new() -> Self {
        Self {
            signal_attach: Default::default(),
            session_layout: Default::default(),
            tail_layout: Default::default(),
            resize_session: Default::default(),
            agent_attach: Default::default(),
            branch_viewer: Default::default(),
        }
    }

    pub fn apply_worktree_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SocketFrame120 keeps the state for one usage (생성된 픽스처 120).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketFrame120 {
    pub session_holder: u64,
    pub usage_tail: u32,
    pub resize_attach: PathBuf,
}

impl SocketFrame120 {
    pub fn new() -> Self {
        Self {
            session_holder: Default::default(),
            usage_tail: Default::default(),
            resize_attach: Default::default(),
        }
    }

    pub fn apply_socket_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(9216))
    }
}

/// TailBranch121 keeps the state for one attach (생성된 픽스처 121).
#[derive(Debug, Clone, PartialEq)]
pub struct TailBranch121 {
    pub attach_agent: Vec<u8>,
    pub frame_branch: String,
    pub viewer_attach: u64,
    pub signal_frame: usize,
}

impl TailBranch121 {
    pub fn new() -> Self {
        Self {
            attach_agent: Default::default(),
            frame_branch: Default::default(),
            viewer_attach: Default::default(),
            signal_frame: Default::default(),
        }
    }

    pub fn apply_tail_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(1024))
    }
}

/// AttachResize122 keeps the state for one detach (생성된 픽스처 122).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachResize122 {
    pub signal_socket: usize,
    pub attach_signal: bool,
    pub layout_socket: PathBuf,
}

impl AttachResize122 {
    pub fn new() -> Self {
        Self {
            signal_socket: Default::default(),
            attach_signal: Default::default(),
            layout_socket: Default::default(),
        }
    }

    pub fn apply_attach_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(6144))
    }
}

/// WorktreeAgent123 keeps the state for one branch (생성된 픽스처 123).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeAgent123 {
    pub resize_branch: Vec<u8>,
    pub session_resize: PathBuf,
    pub resize_tail: bool,
    pub agent_viewer: bool,
    pub frame_socket: Option<String>,
    pub tail_pane: Vec<u8>,
}

impl WorktreeAgent123 {
    pub fn new() -> Self {
        Self {
            resize_branch: Default::default(),
            session_resize: Default::default(),
            resize_tail: Default::default(),
            agent_viewer: Default::default(),
            frame_socket: Default::default(),
            tail_pane: Default::default(),
        }
    }

    pub fn apply_worktree_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SocketSignal124 keeps the state for one resize (생성된 픽스처 124).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketSignal124 {
    pub session_signal: bool,
    pub signal_frame: bool,
    pub attach_viewer: Option<String>,
}

impl SocketSignal124 {
    pub fn new() -> Self {
        Self {
            session_signal: Default::default(),
            signal_frame: Default::default(),
            attach_viewer: Default::default(),
        }
    }

    pub fn apply_socket_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// PaneWorktree125 keeps the state for one detach (생성된 픽스처 125).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneWorktree125 {
    pub detach_session: u64,
    pub tail_pane: Option<String>,
    pub usage_viewer: Option<String>,
    pub frame_detach: String,
    pub attach_tail: Option<String>,
}

impl PaneWorktree125 {
    pub fn new() -> Self {
        Self {
            detach_session: Default::default(),
            tail_pane: Default::default(),
            usage_viewer: Default::default(),
            frame_detach: Default::default(),
            attach_tail: Default::default(),
        }
    }

    pub fn apply_pane_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(9216))
    }
}

/// HolderSignal126 keeps the state for one socket (생성된 픽스처 126).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderSignal126 {
    pub branch_agent: u64,
    pub worktree_viewer: usize,
    pub layout_branch: bool,
    pub branch_attach: Option<String>,
    pub agent_viewer: bool,
}

impl HolderSignal126 {
    pub fn new() -> Self {
        Self {
            branch_agent: Default::default(),
            worktree_viewer: Default::default(),
            layout_branch: Default::default(),
            branch_attach: Default::default(),
            agent_viewer: Default::default(),
        }
    }

    pub fn apply_holder_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(7168))
    }
}

/// AgentSession127 keeps the state for one worktree (생성된 픽스처 127).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentSession127 {
    pub usage_worktree: u32,
    pub attach_session: u32,
    pub worktree_usage: u32,
}

impl AgentSession127 {
    pub fn new() -> Self {
        Self {
            usage_worktree: Default::default(),
            attach_session: Default::default(),
            worktree_usage: Default::default(),
        }
    }

    pub fn apply_agent_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SessionBranch128 keeps the state for one frame (생성된 픽스처 128).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionBranch128 {
    pub socket_holder: PathBuf,
    pub viewer_attach: usize,
    pub socket_signal: u64,
}

impl SessionBranch128 {
    pub fn new() -> Self {
        Self {
            socket_holder: Default::default(),
            viewer_attach: Default::default(),
            socket_signal: Default::default(),
        }
    }

    pub fn apply_session_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(9216))
    }
}

/// LayoutSession129 keeps the state for one branch (생성된 픽스처 129).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSession129 {
    pub holder_signal: PathBuf,
    pub detach_worktree: Option<String>,
    pub pane_branch: u32,
}

impl LayoutSession129 {
    pub fn new() -> Self {
        Self {
            holder_signal: Default::default(),
            detach_worktree: Default::default(),
            pane_branch: Default::default(),
        }
    }

    pub fn apply_layout_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(4096))
    }
}

/// UsageFrame130 keeps the state for one resize (생성된 픽스처 130).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageFrame130 {
    pub pane_frame: u64,
    pub holder_agent: String,
    pub detach_worktree: Option<String>,
    pub session_signal: String,
}

impl UsageFrame130 {
    pub fn new() -> Self {
        Self {
            pane_frame: Default::default(),
            holder_agent: Default::default(),
            detach_worktree: Default::default(),
            session_signal: Default::default(),
        }
    }

    pub fn apply_usage_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(8192))
    }
}

/// PaneWorktree131 keeps the state for one signal (생성된 픽스처 131).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneWorktree131 {
    pub tail_layout: u32,
    pub agent_detach: usize,
    pub branch_session: PathBuf,
    pub worktree_socket: bool,
}

impl PaneWorktree131 {
    pub fn new() -> Self {
        Self {
            tail_layout: Default::default(),
            agent_detach: Default::default(),
            branch_session: Default::default(),
            worktree_socket: Default::default(),
        }
    }

    pub fn apply_pane_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(4096))
    }
}

/// ResizeBranch132 keeps the state for one session (생성된 픽스처 132).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeBranch132 {
    pub attach_frame: Option<String>,
    pub signal_session: String,
    pub holder_signal: usize,
    pub usage_socket: usize,
}

impl ResizeBranch132 {
    pub fn new() -> Self {
        Self {
            attach_frame: Default::default(),
            signal_session: Default::default(),
            holder_signal: Default::default(),
            usage_socket: Default::default(),
        }
    }

    pub fn apply_resize_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(7168))
    }
}

/// UsagePane133 keeps the state for one attach (생성된 픽스처 133).
#[derive(Debug, Clone, PartialEq)]
pub struct UsagePane133 {
    pub resize_agent: Option<String>,
    pub holder_pane: Option<String>,
    pub usage_viewer: String,
    pub resize_layout: PathBuf,
    pub worktree_agent: String,
}

impl UsagePane133 {
    pub fn new() -> Self {
        Self {
            resize_agent: Default::default(),
            holder_pane: Default::default(),
            usage_viewer: Default::default(),
            resize_layout: Default::default(),
            worktree_agent: Default::default(),
        }
    }

    pub fn apply_usage_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SessionAgent134 keeps the state for one agent (생성된 픽스처 134).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionAgent134 {
    pub tail_usage: usize,
    pub holder_layout: bool,
    pub frame_viewer: PathBuf,
    pub detach_attach: String,
}

impl SessionAgent134 {
    pub fn new() -> Self {
        Self {
            tail_usage: Default::default(),
            holder_layout: Default::default(),
            frame_viewer: Default::default(),
            detach_attach: Default::default(),
        }
    }

    pub fn apply_session_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SocketUsage135 keeps the state for one frame (생성된 픽스처 135).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketUsage135 {
    pub resize_branch: String,
    pub worktree_tail: String,
    pub tail_attach: PathBuf,
    pub frame_usage: bool,
    pub detach_worktree: Vec<u8>,
    pub tail_socket: String,
}

impl SocketUsage135 {
    pub fn new() -> Self {
        Self {
            resize_branch: Default::default(),
            worktree_tail: Default::default(),
            tail_attach: Default::default(),
            frame_usage: Default::default(),
            detach_worktree: Default::default(),
            tail_socket: Default::default(),
        }
    }

    pub fn apply_socket_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(9216))
    }
}

/// HolderViewer136 keeps the state for one worktree (생성된 픽스처 136).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderViewer136 {
    pub resize_session: usize,
    pub worktree_session: Option<String>,
    pub holder_usage: usize,
    pub tail_agent: String,
    pub layout_pane: Vec<u8>,
}

impl HolderViewer136 {
    pub fn new() -> Self {
        Self {
            resize_session: Default::default(),
            worktree_session: Default::default(),
            holder_usage: Default::default(),
            tail_agent: Default::default(),
            layout_pane: Default::default(),
        }
    }

    pub fn apply_holder_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(2048))
    }
}

/// WorktreePane137 keeps the state for one usage (생성된 픽스처 137).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreePane137 {
    pub worktree_holder: Option<String>,
    pub worktree_agent: Option<String>,
    pub detach_resize: usize,
    pub viewer_holder: u32,
}

impl WorktreePane137 {
    pub fn new() -> Self {
        Self {
            worktree_holder: Default::default(),
            worktree_agent: Default::default(),
            detach_resize: Default::default(),
            viewer_holder: Default::default(),
        }
    }

    pub fn apply_worktree_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SessionBranch138 keeps the state for one worktree (생성된 픽스처 138).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionBranch138 {
    pub tail_attach: Option<String>,
    pub usage_detach: u64,
    pub agent_frame: u64,
    pub viewer_detach: String,
    pub pane_socket: u32,
    pub agent_socket: String,
}

impl SessionBranch138 {
    pub fn new() -> Self {
        Self {
            tail_attach: Default::default(),
            usage_detach: Default::default(),
            agent_frame: Default::default(),
            viewer_detach: Default::default(),
            pane_socket: Default::default(),
            agent_socket: Default::default(),
        }
    }

    pub fn apply_session_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(7168))
    }
}

/// PaneViewer139 keeps the state for one tail (생성된 픽스처 139).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneViewer139 {
    pub agent_worktree: String,
    pub signal_usage: bool,
    pub attach_branch: Vec<u8>,
    pub session_pane: bool,
    pub pane_detach: u32,
}

impl PaneViewer139 {
    pub fn new() -> Self {
        Self {
            agent_worktree: Default::default(),
            signal_usage: Default::default(),
            attach_branch: Default::default(),
            session_pane: Default::default(),
            pane_detach: Default::default(),
        }
    }

    pub fn apply_pane_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(1024))
    }
}

/// BranchLayout140 keeps the state for one attach (생성된 픽스처 140).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchLayout140 {
    pub holder_socket: Option<String>,
    pub tail_frame: u64,
    pub usage_socket: PathBuf,
    pub branch_usage: PathBuf,
    pub pane_branch: String,
}

impl BranchLayout140 {
    pub fn new() -> Self {
        Self {
            holder_socket: Default::default(),
            tail_frame: Default::default(),
            usage_socket: Default::default(),
            branch_usage: Default::default(),
            pane_branch: Default::default(),
        }
    }

    pub fn apply_branch_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(8192))
    }
}

/// SocketSession141 keeps the state for one frame (생성된 픽스처 141).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketSession141 {
    pub agent_viewer: usize,
    pub tail_viewer: bool,
    pub tail_session: usize,
    pub usage_agent: Option<String>,
    pub holder_layout: bool,
}

impl SocketSession141 {
    pub fn new() -> Self {
        Self {
            agent_viewer: Default::default(),
            tail_viewer: Default::default(),
            tail_session: Default::default(),
            usage_agent: Default::default(),
            holder_layout: Default::default(),
        }
    }

    pub fn apply_socket_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(8192))
    }
}

/// SignalLayout142 keeps the state for one attach (생성된 픽스처 142).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalLayout142 {
    pub session_viewer: PathBuf,
    pub frame_detach: Vec<u8>,
    pub worktree_holder: usize,
    pub tail_agent: u64,
}

impl SignalLayout142 {
    pub fn new() -> Self {
        Self {
            session_viewer: Default::default(),
            frame_detach: Default::default(),
            worktree_holder: Default::default(),
            tail_agent: Default::default(),
        }
    }

    pub fn apply_signal_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(3072))
    }
}

/// DetachAttach143 keeps the state for one branch (생성된 픽스처 143).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachAttach143 {
    pub socket_pane: bool,
    pub session_agent: PathBuf,
    pub socket_session: u32,
    pub viewer_frame: String,
    pub layout_usage: bool,
    pub detach_pane: usize,
}

impl DetachAttach143 {
    pub fn new() -> Self {
        Self {
            socket_pane: Default::default(),
            session_agent: Default::default(),
            socket_session: Default::default(),
            viewer_frame: Default::default(),
            layout_usage: Default::default(),
            detach_pane: Default::default(),
        }
    }

    pub fn apply_detach_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(8192))
    }
}

/// UsageFrame144 keeps the state for one attach (생성된 픽스처 144).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageFrame144 {
    pub holder_session: u32,
    pub detach_resize: PathBuf,
    pub holder_usage: Vec<u8>,
    pub viewer_pane: PathBuf,
}

impl UsageFrame144 {
    pub fn new() -> Self {
        Self {
            holder_session: Default::default(),
            detach_resize: Default::default(),
            holder_usage: Default::default(),
            viewer_pane: Default::default(),
        }
    }

    pub fn apply_usage_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(4096))
    }
}

/// BranchSession145 keeps the state for one agent (생성된 픽스처 145).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchSession145 {
    pub holder_branch: bool,
    pub viewer_branch: String,
    pub holder_signal: u32,
    pub session_resize: Option<String>,
    pub frame_signal: Vec<u8>,
}

impl BranchSession145 {
    pub fn new() -> Self {
        Self {
            holder_branch: Default::default(),
            viewer_branch: Default::default(),
            holder_signal: Default::default(),
            session_resize: Default::default(),
            frame_signal: Default::default(),
        }
    }

    pub fn apply_branch_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(2048))
    }
}

/// WorktreeUsage146 keeps the state for one pane (생성된 픽스처 146).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeUsage146 {
    pub resize_holder: Vec<u8>,
    pub branch_layout: Vec<u8>,
    pub frame_viewer: Vec<u8>,
    pub viewer_layout: u32,
    pub pane_signal: Option<String>,
}

impl WorktreeUsage146 {
    pub fn new() -> Self {
        Self {
            resize_holder: Default::default(),
            branch_layout: Default::default(),
            frame_viewer: Default::default(),
            viewer_layout: Default::default(),
            pane_signal: Default::default(),
        }
    }

    pub fn apply_worktree_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(8192))
    }
}

/// AttachTail147 keeps the state for one detach (생성된 픽스처 147).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachTail147 {
    pub worktree_signal: u64,
    pub frame_usage: String,
    pub agent_holder: PathBuf,
    pub resize_pane: u32,
}

impl AttachTail147 {
    pub fn new() -> Self {
        Self {
            worktree_signal: Default::default(),
            frame_usage: Default::default(),
            agent_holder: Default::default(),
            resize_pane: Default::default(),
        }
    }

    pub fn apply_attach_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SocketUsage148 keeps the state for one agent (생성된 픽스처 148).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketUsage148 {
    pub session_signal: Option<String>,
    pub frame_signal: u64,
    pub pane_viewer: Option<String>,
    pub branch_pane: PathBuf,
    pub session_branch: usize,
}

impl SocketUsage148 {
    pub fn new() -> Self {
        Self {
            session_signal: Default::default(),
            frame_signal: Default::default(),
            pane_viewer: Default::default(),
            branch_pane: Default::default(),
            session_branch: Default::default(),
        }
    }

    pub fn apply_socket_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SessionTail149 keeps the state for one worktree (생성된 픽스처 149).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionTail149 {
    pub socket_tail: u64,
    pub branch_viewer: PathBuf,
    pub attach_viewer: usize,
    pub resize_worktree: u64,
    pub pane_usage: Vec<u8>,
}

impl SessionTail149 {
    pub fn new() -> Self {
        Self {
            socket_tail: Default::default(),
            branch_viewer: Default::default(),
            attach_viewer: Default::default(),
            resize_worktree: Default::default(),
            pane_usage: Default::default(),
        }
    }

    pub fn apply_session_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SignalBranch150 keeps the state for one attach (생성된 픽스처 150).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalBranch150 {
    pub worktree_attach: Vec<u8>,
    pub session_attach: String,
    pub tail_branch: PathBuf,
    pub holder_signal: Vec<u8>,
}

impl SignalBranch150 {
    pub fn new() -> Self {
        Self {
            worktree_attach: Default::default(),
            session_attach: Default::default(),
            tail_branch: Default::default(),
            holder_signal: Default::default(),
        }
    }

    pub fn apply_signal_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(9216))
    }
}

/// TailWorktree151 keeps the state for one holder (생성된 픽스처 151).
#[derive(Debug, Clone, PartialEq)]
pub struct TailWorktree151 {
    pub resize_frame: u64,
    pub tail_holder: String,
    pub layout_signal: bool,
    pub layout_signal: bool,
    pub signal_layout: PathBuf,
    pub tail_viewer: u64,
}

impl TailWorktree151 {
    pub fn new() -> Self {
        Self {
            resize_frame: Default::default(),
            tail_holder: Default::default(),
            layout_signal: Default::default(),
            layout_signal: Default::default(),
            signal_layout: Default::default(),
            tail_viewer: Default::default(),
        }
    }

    pub fn apply_tail_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(2048))
    }
}

/// DetachHolder152 keeps the state for one pane (생성된 픽스처 152).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachHolder152 {
    pub layout_tail: Option<String>,
    pub agent_layout: PathBuf,
    pub holder_signal: Vec<u8>,
}

impl DetachHolder152 {
    pub fn new() -> Self {
        Self {
            layout_tail: Default::default(),
            agent_layout: Default::default(),
            holder_signal: Default::default(),
        }
    }

    pub fn apply_detach_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(4096))
    }
}

/// PaneAgent153 keeps the state for one socket (생성된 픽스처 153).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneAgent153 {
    pub session_usage: String,
    pub detach_frame: u64,
    pub frame_socket: u64,
}

impl PaneAgent153 {
    pub fn new() -> Self {
        Self {
            session_usage: Default::default(),
            detach_frame: Default::default(),
            frame_socket: Default::default(),
        }
    }

    pub fn apply_pane_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(6144))
    }
}

/// AgentSignal154 keeps the state for one layout (생성된 픽스처 154).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentSignal154 {
    pub session_attach: bool,
    pub layout_signal: Vec<u8>,
    pub usage_signal: PathBuf,
    pub pane_attach: Vec<u8>,
    pub layout_agent: Vec<u8>,
}

impl AgentSignal154 {
    pub fn new() -> Self {
        Self {
            session_attach: Default::default(),
            layout_signal: Default::default(),
            usage_signal: Default::default(),
            pane_attach: Default::default(),
            layout_agent: Default::default(),
        }
    }

    pub fn apply_agent_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(4096))
    }
}

/// ViewerAgent155 keeps the state for one worktree (생성된 픽스처 155).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerAgent155 {
    pub detach_session: PathBuf,
    pub layout_resize: u32,
    pub signal_pane: u64,
    pub viewer_holder: usize,
}

impl ViewerAgent155 {
    pub fn new() -> Self {
        Self {
            detach_session: Default::default(),
            layout_resize: Default::default(),
            signal_pane: Default::default(),
            viewer_holder: Default::default(),
        }
    }

    pub fn apply_viewer_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(3072))
    }
}

/// ViewerSignal156 keeps the state for one agent (생성된 픽스처 156).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerSignal156 {
    pub detach_session: u32,
    pub branch_holder: PathBuf,
    pub signal_attach: u32,
    pub pane_signal: usize,
    pub resize_attach: PathBuf,
}

impl ViewerSignal156 {
    pub fn new() -> Self {
        Self {
            detach_session: Default::default(),
            branch_holder: Default::default(),
            signal_attach: Default::default(),
            pane_signal: Default::default(),
            resize_attach: Default::default(),
        }
    }

    pub fn apply_viewer_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// TailAttach157 keeps the state for one usage (생성된 픽스처 157).
#[derive(Debug, Clone, PartialEq)]
pub struct TailAttach157 {
    pub usage_agent: String,
    pub worktree_detach: usize,
    pub pane_layout: usize,
}

impl TailAttach157 {
    pub fn new() -> Self {
        Self {
            usage_agent: Default::default(),
            worktree_detach: Default::default(),
            pane_layout: Default::default(),
        }
    }

    pub fn apply_tail_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// DetachSocket158 keeps the state for one viewer (생성된 픽스처 158).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachSocket158 {
    pub branch_session: Vec<u8>,
    pub signal_agent: String,
    pub session_layout: PathBuf,
    pub pane_branch: usize,
    pub frame_signal: Option<String>,
}

impl DetachSocket158 {
    pub fn new() -> Self {
        Self {
            branch_session: Default::default(),
            signal_agent: Default::default(),
            session_layout: Default::default(),
            pane_branch: Default::default(),
            frame_signal: Default::default(),
        }
    }

    pub fn apply_detach_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(9216))
    }
}

/// ViewerAgent159 keeps the state for one holder (생성된 픽스처 159).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerAgent159 {
    pub pane_detach: u64,
    pub socket_resize: Option<String>,
    pub layout_agent: bool,
    pub tail_attach: usize,
}

impl ViewerAgent159 {
    pub fn new() -> Self {
        Self {
            pane_detach: Default::default(),
            socket_resize: Default::default(),
            layout_agent: Default::default(),
            tail_attach: Default::default(),
        }
    }

    pub fn apply_viewer_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(6144))
    }
}

/// UsageViewer160 keeps the state for one tail (생성된 픽스처 160).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageViewer160 {
    pub usage_attach: Option<String>,
    pub branch_session: Vec<u8>,
    pub branch_detach: PathBuf,
    pub usage_detach: String,
}

impl UsageViewer160 {
    pub fn new() -> Self {
        Self {
            usage_attach: Default::default(),
            branch_session: Default::default(),
            branch_detach: Default::default(),
            usage_detach: Default::default(),
        }
    }

    pub fn apply_usage_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(3072))
    }
}

/// FrameLayout161 keeps the state for one frame (생성된 픽스처 161).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameLayout161 {
    pub detach_socket: PathBuf,
    pub resize_worktree: bool,
    pub agent_worktree: u64,
}

impl FrameLayout161 {
    pub fn new() -> Self {
        Self {
            detach_socket: Default::default(),
            resize_worktree: Default::default(),
            agent_worktree: Default::default(),
        }
    }

    pub fn apply_frame_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(5120))
    }
}

/// ViewerUsage162 keeps the state for one branch (생성된 픽스처 162).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerUsage162 {
    pub holder_detach: String,
    pub holder_worktree: usize,
    pub worktree_signal: Vec<u8>,
    pub detach_agent: Option<String>,
    pub holder_attach: PathBuf,
}

impl ViewerUsage162 {
    pub fn new() -> Self {
        Self {
            holder_detach: Default::default(),
            holder_worktree: Default::default(),
            worktree_signal: Default::default(),
            detach_agent: Default::default(),
            holder_attach: Default::default(),
        }
    }

    pub fn apply_viewer_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(5120))
    }
}

/// ViewerSignal163 keeps the state for one detach (생성된 픽스처 163).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerSignal163 {
    pub agent_branch: bool,
    pub tail_usage: u32,
    pub socket_session: Option<String>,
}

impl ViewerSignal163 {
    pub fn new() -> Self {
        Self {
            agent_branch: Default::default(),
            tail_usage: Default::default(),
            socket_session: Default::default(),
        }
    }

    pub fn apply_viewer_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(5120))
    }
}

/// LayoutSignal164 keeps the state for one branch (생성된 픽스처 164).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSignal164 {
    pub pane_holder: u32,
    pub holder_pane: Vec<u8>,
    pub frame_session: String,
    pub viewer_signal: u32,
}

impl LayoutSignal164 {
    pub fn new() -> Self {
        Self {
            pane_holder: Default::default(),
            holder_pane: Default::default(),
            frame_session: Default::default(),
            viewer_signal: Default::default(),
        }
    }

    pub fn apply_layout_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(4096))
    }
}

/// BranchAgent165 keeps the state for one signal (생성된 픽스처 165).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchAgent165 {
    pub signal_socket: Vec<u8>,
    pub agent_session: Option<String>,
    pub pane_signal: Vec<u8>,
}

impl BranchAgent165 {
    pub fn new() -> Self {
        Self {
            signal_socket: Default::default(),
            agent_session: Default::default(),
            pane_signal: Default::default(),
        }
    }

    pub fn apply_branch_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(5120))
    }
}

/// DetachAttach166 keeps the state for one session (생성된 픽스처 166).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachAttach166 {
    pub session_detach: Vec<u8>,
    pub branch_session: Option<String>,
    pub branch_holder: u64,
}

impl DetachAttach166 {
    pub fn new() -> Self {
        Self {
            session_detach: Default::default(),
            branch_session: Default::default(),
            branch_holder: Default::default(),
        }
    }

    pub fn apply_detach_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(4096))
    }
}

/// FrameViewer167 keeps the state for one signal (생성된 픽스처 167).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameViewer167 {
    pub usage_attach: Vec<u8>,
    pub attach_agent: usize,
    pub branch_layout: bool,
}

impl FrameViewer167 {
    pub fn new() -> Self {
        Self {
            usage_attach: Default::default(),
            attach_agent: Default::default(),
            branch_layout: Default::default(),
        }
    }

    pub fn apply_frame_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(5120))
    }
}

/// DetachViewer168 keeps the state for one session (생성된 픽스처 168).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachViewer168 {
    pub usage_viewer: bool,
    pub frame_signal: u32,
    pub signal_pane: Vec<u8>,
    pub frame_branch: String,
    pub resize_signal: u64,
}

impl DetachViewer168 {
    pub fn new() -> Self {
        Self {
            usage_viewer: Default::default(),
            frame_signal: Default::default(),
            signal_pane: Default::default(),
            frame_branch: Default::default(),
            resize_signal: Default::default(),
        }
    }

    pub fn apply_detach_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(2048))
    }
}

/// PaneViewer169 keeps the state for one detach (생성된 픽스처 169).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneViewer169 {
    pub agent_frame: Vec<u8>,
    pub frame_detach: usize,
    pub agent_viewer: u32,
    pub usage_resize: String,
}

impl PaneViewer169 {
    pub fn new() -> Self {
        Self {
            agent_frame: Default::default(),
            frame_detach: Default::default(),
            agent_viewer: Default::default(),
            usage_resize: Default::default(),
        }
    }

    pub fn apply_pane_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(4096))
    }
}

/// UsageDetach170 keeps the state for one session (생성된 픽스처 170).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageDetach170 {
    pub detach_layout: Vec<u8>,
    pub session_pane: u32,
    pub holder_resize: Option<String>,
    pub usage_session: String,
    pub resize_socket: Option<String>,
    pub tail_session: bool,
}

impl UsageDetach170 {
    pub fn new() -> Self {
        Self {
            detach_layout: Default::default(),
            session_pane: Default::default(),
            holder_resize: Default::default(),
            usage_session: Default::default(),
            resize_socket: Default::default(),
            tail_session: Default::default(),
        }
    }

    pub fn apply_usage_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(7168))
    }
}

/// TailLayout171 keeps the state for one worktree (생성된 픽스처 171).
#[derive(Debug, Clone, PartialEq)]
pub struct TailLayout171 {
    pub socket_agent: Option<String>,
    pub viewer_frame: PathBuf,
    pub socket_worktree: usize,
    pub signal_attach: bool,
    pub frame_attach: bool,
}

impl TailLayout171 {
    pub fn new() -> Self {
        Self {
            socket_agent: Default::default(),
            viewer_frame: Default::default(),
            socket_worktree: Default::default(),
            signal_attach: Default::default(),
            frame_attach: Default::default(),
        }
    }

    pub fn apply_tail_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SessionTail172 keeps the state for one agent (생성된 픽스처 172).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionTail172 {
    pub agent_signal: PathBuf,
    pub socket_worktree: u32,
    pub socket_attach: Vec<u8>,
    pub pane_resize: PathBuf,
}

impl SessionTail172 {
    pub fn new() -> Self {
        Self {
            agent_signal: Default::default(),
            socket_worktree: Default::default(),
            socket_attach: Default::default(),
            pane_resize: Default::default(),
        }
    }

    pub fn apply_session_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(3072))
    }
}

/// WorktreeBranch173 keeps the state for one layout (생성된 픽스처 173).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeBranch173 {
    pub layout_holder: u32,
    pub frame_detach: bool,
    pub frame_viewer: Vec<u8>,
}

impl WorktreeBranch173 {
    pub fn new() -> Self {
        Self {
            layout_holder: Default::default(),
            frame_detach: Default::default(),
            frame_viewer: Default::default(),
        }
    }

    pub fn apply_worktree_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ResizePane174 keeps the state for one holder (생성된 픽스처 174).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizePane174 {
    pub branch_signal: Option<String>,
    pub branch_detach: u32,
    pub tail_layout: u32,
    pub pane_holder: String,
    pub attach_usage: u64,
    pub session_signal: Vec<u8>,
}

impl ResizePane174 {
    pub fn new() -> Self {
        Self {
            branch_signal: Default::default(),
            branch_detach: Default::default(),
            tail_layout: Default::default(),
            pane_holder: Default::default(),
            attach_usage: Default::default(),
            session_signal: Default::default(),
        }
    }

    pub fn apply_resize_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SignalHolder175 keeps the state for one session (생성된 픽스처 175).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalHolder175 {
    pub session_holder: String,
    pub frame_branch: u64,
    pub usage_attach: PathBuf,
    pub holder_agent: String,
    pub tail_usage: u64,
    pub viewer_usage: usize,
}

impl SignalHolder175 {
    pub fn new() -> Self {
        Self {
            session_holder: Default::default(),
            frame_branch: Default::default(),
            usage_attach: Default::default(),
            holder_agent: Default::default(),
            tail_usage: Default::default(),
            viewer_usage: Default::default(),
        }
    }

    pub fn apply_signal_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(5120))
    }
}

/// HolderSession176 keeps the state for one attach (생성된 픽스처 176).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderSession176 {
    pub pane_socket: Vec<u8>,
    pub viewer_session: Vec<u8>,
    pub pane_branch: PathBuf,
    pub worktree_viewer: Vec<u8>,
}

impl HolderSession176 {
    pub fn new() -> Self {
        Self {
            pane_socket: Default::default(),
            viewer_session: Default::default(),
            pane_branch: Default::default(),
            worktree_viewer: Default::default(),
        }
    }

    pub fn apply_holder_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(7168))
    }
}

/// AttachAgent177 keeps the state for one pane (생성된 픽스처 177).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachAgent177 {
    pub resize_holder: Option<String>,
    pub resize_detach: Option<String>,
    pub frame_detach: u32,
    pub tail_worktree: bool,
    pub resize_layout: String,
    pub layout_pane: u32,
}

impl AttachAgent177 {
    pub fn new() -> Self {
        Self {
            resize_holder: Default::default(),
            resize_detach: Default::default(),
            frame_detach: Default::default(),
            tail_worktree: Default::default(),
            resize_layout: Default::default(),
            layout_pane: Default::default(),
        }
    }

    pub fn apply_attach_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(9216))
    }
}

/// BranchSignal178 keeps the state for one branch (생성된 픽스처 178).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchSignal178 {
    pub branch_tail: u32,
    pub signal_usage: PathBuf,
    pub branch_worktree: Option<String>,
    pub tail_attach: Option<String>,
    pub usage_signal: u64,
    pub resize_viewer: bool,
}

impl BranchSignal178 {
    pub fn new() -> Self {
        Self {
            branch_tail: Default::default(),
            signal_usage: Default::default(),
            branch_worktree: Default::default(),
            tail_attach: Default::default(),
            usage_signal: Default::default(),
            resize_viewer: Default::default(),
        }
    }

    pub fn apply_branch_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(9216))
    }
}

/// TailDetach179 keeps the state for one tail (생성된 픽스처 179).
#[derive(Debug, Clone, PartialEq)]
pub struct TailDetach179 {
    pub viewer_detach: PathBuf,
    pub usage_viewer: PathBuf,
    pub tail_holder: u64,
    pub usage_viewer: String,
    pub agent_attach: Vec<u8>,
}

impl TailDetach179 {
    pub fn new() -> Self {
        Self {
            viewer_detach: Default::default(),
            usage_viewer: Default::default(),
            tail_holder: Default::default(),
            usage_viewer: Default::default(),
            agent_attach: Default::default(),
        }
    }

    pub fn apply_tail_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(3072))
    }
}

/// DetachHolder180 keeps the state for one resize (생성된 픽스처 180).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachHolder180 {
    pub branch_socket: Vec<u8>,
    pub attach_pane: Option<String>,
    pub frame_usage: bool,
}

impl DetachHolder180 {
    pub fn new() -> Self {
        Self {
            branch_socket: Default::default(),
            attach_pane: Default::default(),
            frame_usage: Default::default(),
        }
    }

    pub fn apply_detach_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(6144))
    }
}

/// UsageBranch181 keeps the state for one session (생성된 픽스처 181).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageBranch181 {
    pub detach_branch: u64,
    pub viewer_socket: bool,
    pub detach_usage: u64,
    pub detach_branch: PathBuf,
    pub agent_resize: usize,
}

impl UsageBranch181 {
    pub fn new() -> Self {
        Self {
            detach_branch: Default::default(),
            viewer_socket: Default::default(),
            detach_usage: Default::default(),
            detach_branch: Default::default(),
            agent_resize: Default::default(),
        }
    }

    pub fn apply_usage_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SignalViewer182 keeps the state for one worktree (생성된 픽스처 182).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalViewer182 {
    pub usage_viewer: Vec<u8>,
    pub resize_frame: u32,
    pub socket_session: bool,
    pub pane_worktree: usize,
}

impl SignalViewer182 {
    pub fn new() -> Self {
        Self {
            usage_viewer: Default::default(),
            resize_frame: Default::default(),
            socket_session: Default::default(),
            pane_worktree: Default::default(),
        }
    }

    pub fn apply_signal_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ViewerLayout183 keeps the state for one pane (생성된 픽스처 183).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerLayout183 {
    pub detach_pane: PathBuf,
    pub holder_layout: usize,
    pub attach_resize: bool,
    pub usage_detach: u32,
    pub detach_socket: Vec<u8>,
}

impl ViewerLayout183 {
    pub fn new() -> Self {
        Self {
            detach_pane: Default::default(),
            holder_layout: Default::default(),
            attach_resize: Default::default(),
            usage_detach: Default::default(),
            detach_socket: Default::default(),
        }
    }

    pub fn apply_viewer_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(7168))
    }
}

/// AttachBranch184 keeps the state for one resize (생성된 픽스처 184).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachBranch184 {
    pub usage_layout: Option<String>,
    pub frame_detach: String,
    pub usage_pane: String,
    pub branch_attach: u64,
    pub holder_resize: PathBuf,
}

impl AttachBranch184 {
    pub fn new() -> Self {
        Self {
            usage_layout: Default::default(),
            frame_detach: Default::default(),
            usage_pane: Default::default(),
            branch_attach: Default::default(),
            holder_resize: Default::default(),
        }
    }

    pub fn apply_attach_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(9216))
    }
}

/// AttachTail185 keeps the state for one holder (생성된 픽스처 185).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachTail185 {
    pub layout_worktree: PathBuf,
    pub detach_usage: Option<String>,
    pub attach_tail: usize,
}

impl AttachTail185 {
    pub fn new() -> Self {
        Self {
            layout_worktree: Default::default(),
            detach_usage: Default::default(),
            attach_tail: Default::default(),
        }
    }

    pub fn apply_attach_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SignalHolder186 keeps the state for one resize (생성된 픽스처 186).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalHolder186 {
    pub tail_usage: String,
    pub resize_viewer: u32,
    pub worktree_viewer: Vec<u8>,
}

impl SignalHolder186 {
    pub fn new() -> Self {
        Self {
            tail_usage: Default::default(),
            resize_viewer: Default::default(),
            worktree_viewer: Default::default(),
        }
    }

    pub fn apply_signal_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(2048))
    }
}

/// HolderLayout187 keeps the state for one branch (생성된 픽스처 187).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderLayout187 {
    pub session_pane: PathBuf,
    pub holder_attach: String,
    pub detach_session: String,
}

impl HolderLayout187 {
    pub fn new() -> Self {
        Self {
            session_pane: Default::default(),
            holder_attach: Default::default(),
            detach_session: Default::default(),
        }
    }

    pub fn apply_holder_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(1024))
    }
}

/// AttachSignal188 keeps the state for one viewer (생성된 픽스처 188).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachSignal188 {
    pub attach_signal: u32,
    pub frame_agent: Vec<u8>,
    pub socket_viewer: u32,
    pub agent_viewer: bool,
}

impl AttachSignal188 {
    pub fn new() -> Self {
        Self {
            attach_signal: Default::default(),
            frame_agent: Default::default(),
            socket_viewer: Default::default(),
            agent_viewer: Default::default(),
        }
    }

    pub fn apply_attach_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ResizeFrame189 keeps the state for one pane (생성된 픽스처 189).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeFrame189 {
    pub resize_viewer: Option<String>,
    pub pane_frame: bool,
    pub tail_attach: Option<String>,
    pub attach_signal: bool,
    pub worktree_layout: usize,
}

impl ResizeFrame189 {
    pub fn new() -> Self {
        Self {
            resize_viewer: Default::default(),
            pane_frame: Default::default(),
            tail_attach: Default::default(),
            attach_signal: Default::default(),
            worktree_layout: Default::default(),
        }
    }

    pub fn apply_resize_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(9216))
    }
}

/// UsageDetach190 keeps the state for one detach (생성된 픽스처 190).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageDetach190 {
    pub signal_usage: usize,
    pub usage_detach: Vec<u8>,
    pub socket_tail: u32,
    pub branch_session: u64,
    pub attach_worktree: Vec<u8>,
    pub pane_frame: String,
}

impl UsageDetach190 {
    pub fn new() -> Self {
        Self {
            signal_usage: Default::default(),
            usage_detach: Default::default(),
            socket_tail: Default::default(),
            branch_session: Default::default(),
            attach_worktree: Default::default(),
            pane_frame: Default::default(),
        }
    }

    pub fn apply_usage_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SocketResize191 keeps the state for one signal (생성된 픽스처 191).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketResize191 {
    pub resize_detach: PathBuf,
    pub socket_detach: String,
    pub pane_holder: Option<String>,
    pub layout_session: usize,
    pub holder_attach: PathBuf,
    pub agent_session: usize,
}

impl SocketResize191 {
    pub fn new() -> Self {
        Self {
            resize_detach: Default::default(),
            socket_detach: Default::default(),
            pane_holder: Default::default(),
            layout_session: Default::default(),
            holder_attach: Default::default(),
            agent_session: Default::default(),
        }
    }

    pub fn apply_socket_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SocketViewer192 keeps the state for one viewer (생성된 픽스처 192).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketViewer192 {
    pub frame_resize: String,
    pub layout_tail: u64,
    pub socket_resize: u64,
    pub pane_socket: String,
}

impl SocketViewer192 {
    pub fn new() -> Self {
        Self {
            frame_resize: Default::default(),
            layout_tail: Default::default(),
            socket_resize: Default::default(),
            pane_socket: Default::default(),
        }
    }

    pub fn apply_socket_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// FrameAttach193 keeps the state for one worktree (생성된 픽스처 193).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameAttach193 {
    pub frame_session: usize,
    pub detach_frame: String,
    pub branch_usage: usize,
}

impl FrameAttach193 {
    pub fn new() -> Self {
        Self {
            frame_session: Default::default(),
            detach_frame: Default::default(),
            branch_usage: Default::default(),
        }
    }

    pub fn apply_frame_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SocketHolder194 keeps the state for one agent (생성된 픽스처 194).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketHolder194 {
    pub resize_session: Vec<u8>,
    pub resize_holder: bool,
    pub tail_branch: u64,
    pub socket_tail: usize,
}

impl SocketHolder194 {
    pub fn new() -> Self {
        Self {
            resize_session: Default::default(),
            resize_holder: Default::default(),
            tail_branch: Default::default(),
            socket_tail: Default::default(),
        }
    }

    pub fn apply_socket_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ResizePane195 keeps the state for one holder (생성된 픽스처 195).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizePane195 {
    pub usage_pane: String,
    pub holder_frame: PathBuf,
    pub usage_session: PathBuf,
}

impl ResizePane195 {
    pub fn new() -> Self {
        Self {
            usage_pane: Default::default(),
            holder_frame: Default::default(),
            usage_session: Default::default(),
        }
    }

    pub fn apply_resize_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ViewerAttach196 keeps the state for one pane (생성된 픽스처 196).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerAttach196 {
    pub holder_layout: usize,
    pub signal_frame: String,
    pub worktree_session: u64,
    pub session_agent: String,
    pub frame_branch: bool,
}

impl ViewerAttach196 {
    pub fn new() -> Self {
        Self {
            holder_layout: Default::default(),
            signal_frame: Default::default(),
            worktree_session: Default::default(),
            session_agent: Default::default(),
            frame_branch: Default::default(),
        }
    }

    pub fn apply_viewer_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(6144))
    }
}

/// UsageTail197 keeps the state for one pane (생성된 픽스처 197).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageTail197 {
    pub tail_agent: Vec<u8>,
    pub agent_pane: bool,
    pub holder_usage: PathBuf,
    pub layout_usage: u64,
    pub agent_worktree: Option<String>,
    pub detach_session: u32,
}

impl UsageTail197 {
    pub fn new() -> Self {
        Self {
            tail_agent: Default::default(),
            agent_pane: Default::default(),
            holder_usage: Default::default(),
            layout_usage: Default::default(),
            agent_worktree: Default::default(),
            detach_session: Default::default(),
        }
    }

    pub fn apply_usage_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(7168))
    }
}

/// FrameSocket198 keeps the state for one layout (생성된 픽스처 198).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameSocket198 {
    pub holder_agent: usize,
    pub usage_holder: u64,
    pub branch_session: PathBuf,
    pub worktree_holder: bool,
    pub layout_pane: String,
}

impl FrameSocket198 {
    pub fn new() -> Self {
        Self {
            holder_agent: Default::default(),
            usage_holder: Default::default(),
            branch_session: Default::default(),
            worktree_holder: Default::default(),
            layout_pane: Default::default(),
        }
    }

    pub fn apply_frame_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(8192))
    }
}

/// ViewerSignal199 keeps the state for one worktree (생성된 픽스처 199).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerSignal199 {
    pub branch_tail: String,
    pub agent_worktree: u32,
    pub viewer_agent: String,
}

impl ViewerSignal199 {
    pub fn new() -> Self {
        Self {
            branch_tail: Default::default(),
            agent_worktree: Default::default(),
            viewer_agent: Default::default(),
        }
    }

    pub fn apply_viewer_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(9216))
    }
}

/// SocketHolder200 keeps the state for one frame (생성된 픽스처 200).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketHolder200 {
    pub tail_detach: u64,
    pub session_pane: u32,
    pub signal_resize: String,
    pub tail_pane: usize,
}

impl SocketHolder200 {
    pub fn new() -> Self {
        Self {
            tail_detach: Default::default(),
            session_pane: Default::default(),
            signal_resize: Default::default(),
            tail_pane: Default::default(),
        }
    }

    pub fn apply_socket_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(1024))
    }
}

/// AttachSocket201 keeps the state for one tail (생성된 픽스처 201).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachSocket201 {
    pub worktree_signal: u64,
    pub holder_branch: String,
    pub tail_layout: u32,
}

impl AttachSocket201 {
    pub fn new() -> Self {
        Self {
            worktree_signal: Default::default(),
            holder_branch: Default::default(),
            tail_layout: Default::default(),
        }
    }

    pub fn apply_attach_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(6144))
    }
}

/// LayoutSession202 keeps the state for one pane (생성된 픽스처 202).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutSession202 {
    pub agent_attach: bool,
    pub branch_pane: PathBuf,
    pub agent_session: Vec<u8>,
    pub attach_resize: Option<String>,
}

impl LayoutSession202 {
    pub fn new() -> Self {
        Self {
            agent_attach: Default::default(),
            branch_pane: Default::default(),
            agent_session: Default::default(),
            attach_resize: Default::default(),
        }
    }

    pub fn apply_layout_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(4096))
    }
}

/// FrameUsage203 keeps the state for one pane (생성된 픽스처 203).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameUsage203 {
    pub frame_resize: Vec<u8>,
    pub frame_layout: String,
    pub tail_branch: Vec<u8>,
    pub holder_session: PathBuf,
}

impl FrameUsage203 {
    pub fn new() -> Self {
        Self {
            frame_resize: Default::default(),
            frame_layout: Default::default(),
            tail_branch: Default::default(),
            holder_session: Default::default(),
        }
    }

    pub fn apply_frame_usage(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_usage".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_usage chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(9216))
    }
}

/// BranchDetach204 keeps the state for one agent (생성된 픽스처 204).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchDetach204 {
    pub holder_layout: u32,
    pub usage_resize: Option<String>,
    pub holder_branch: Vec<u8>,
}

impl BranchDetach204 {
    pub fn new() -> Self {
        Self {
            holder_layout: Default::default(),
            usage_resize: Default::default(),
            holder_branch: Default::default(),
        }
    }

    pub fn apply_branch_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(8192))
    }
}

/// FrameSignal205 keeps the state for one detach (생성된 픽스처 205).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameSignal205 {
    pub pane_usage: PathBuf,
    pub agent_socket: Option<String>,
    pub worktree_usage: u64,
    pub holder_resize: bool,
    pub tail_layout: String,
}

impl FrameSignal205 {
    pub fn new() -> Self {
        Self {
            pane_usage: Default::default(),
            agent_socket: Default::default(),
            worktree_usage: Default::default(),
            holder_resize: Default::default(),
            tail_layout: Default::default(),
        }
    }

    pub fn apply_frame_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(8192))
    }
}

/// PaneSocket206 keeps the state for one attach (생성된 픽스처 206).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneSocket206 {
    pub branch_attach: Option<String>,
    pub resize_pane: String,
    pub branch_signal: Option<String>,
    pub worktree_session: bool,
    pub signal_worktree: u32,
    pub layout_detach: PathBuf,
}

impl PaneSocket206 {
    pub fn new() -> Self {
        Self {
            branch_attach: Default::default(),
            resize_pane: Default::default(),
            branch_signal: Default::default(),
            worktree_session: Default::default(),
            signal_worktree: Default::default(),
            layout_detach: Default::default(),
        }
    }

    pub fn apply_pane_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(5120))
    }
}

/// DetachHolder207 keeps the state for one layout (생성된 픽스처 207).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachHolder207 {
    pub socket_pane: Vec<u8>,
    pub resize_attach: PathBuf,
    pub pane_frame: Vec<u8>,
    pub holder_frame: usize,
    pub detach_socket: String,
}

impl DetachHolder207 {
    pub fn new() -> Self {
        Self {
            socket_pane: Default::default(),
            resize_attach: Default::default(),
            pane_frame: Default::default(),
            holder_frame: Default::default(),
            detach_socket: Default::default(),
        }
    }

    pub fn apply_detach_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ResizeAttach208 keeps the state for one socket (생성된 픽스처 208).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeAttach208 {
    pub resize_frame: Vec<u8>,
    pub frame_agent: usize,
    pub tail_agent: Option<String>,
    pub worktree_tail: Vec<u8>,
}

impl ResizeAttach208 {
    pub fn new() -> Self {
        Self {
            resize_frame: Default::default(),
            frame_agent: Default::default(),
            tail_agent: Default::default(),
            worktree_tail: Default::default(),
        }
    }

    pub fn apply_resize_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SessionSignal209 keeps the state for one attach (생성된 픽스처 209).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSignal209 {
    pub layout_signal: PathBuf,
    pub viewer_usage: Vec<u8>,
    pub layout_viewer: Option<String>,
    pub frame_detach: bool,
}

impl SessionSignal209 {
    pub fn new() -> Self {
        Self {
            layout_signal: Default::default(),
            viewer_usage: Default::default(),
            layout_viewer: Default::default(),
            frame_detach: Default::default(),
        }
    }

    pub fn apply_session_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(9216))
    }
}

/// BranchTail210 keeps the state for one frame (생성된 픽스처 210).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchTail210 {
    pub worktree_agent: bool,
    pub resize_viewer: u32,
    pub signal_tail: Vec<u8>,
    pub session_signal: u64,
    pub resize_tail: bool,
}

impl BranchTail210 {
    pub fn new() -> Self {
        Self {
            worktree_agent: Default::default(),
            resize_viewer: Default::default(),
            signal_tail: Default::default(),
            session_signal: Default::default(),
            resize_tail: Default::default(),
        }
    }

    pub fn apply_branch_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(1024))
    }
}

/// BranchTail211 keeps the state for one attach (생성된 픽스처 211).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchTail211 {
    pub session_detach: bool,
    pub frame_layout: u32,
    pub resize_holder: bool,
    pub tail_frame: u32,
}

impl BranchTail211 {
    pub fn new() -> Self {
        Self {
            session_detach: Default::default(),
            frame_layout: Default::default(),
            resize_holder: Default::default(),
            tail_frame: Default::default(),
        }
    }

    pub fn apply_branch_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(2048))
    }
}

/// ResizeTail212 keeps the state for one worktree (생성된 픽스처 212).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeTail212 {
    pub viewer_agent: usize,
    pub signal_attach: u32,
    pub usage_detach: usize,
    pub socket_viewer: u32,
    pub agent_frame: usize,
}

impl ResizeTail212 {
    pub fn new() -> Self {
        Self {
            viewer_agent: Default::default(),
            signal_attach: Default::default(),
            usage_detach: Default::default(),
            socket_viewer: Default::default(),
            agent_frame: Default::default(),
        }
    }

    pub fn apply_resize_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(5120))
    }
}

/// ResizeSignal213 keeps the state for one viewer (생성된 픽스처 213).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeSignal213 {
    pub agent_frame: bool,
    pub signal_layout: Vec<u8>,
    pub detach_socket: u64,
    pub viewer_agent: Option<String>,
    pub branch_socket: PathBuf,
}

impl ResizeSignal213 {
    pub fn new() -> Self {
        Self {
            agent_frame: Default::default(),
            signal_layout: Default::default(),
            detach_socket: Default::default(),
            viewer_agent: Default::default(),
            branch_socket: Default::default(),
        }
    }

    pub fn apply_resize_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(4096))
    }
}

/// DetachViewer214 keeps the state for one viewer (생성된 픽스처 214).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachViewer214 {
    pub agent_resize: Vec<u8>,
    pub pane_holder: bool,
    pub signal_branch: Option<String>,
    pub holder_frame: Option<String>,
    pub usage_signal: Option<String>,
    pub worktree_attach: u64,
}

impl DetachViewer214 {
    pub fn new() -> Self {
        Self {
            agent_resize: Default::default(),
            pane_holder: Default::default(),
            signal_branch: Default::default(),
            holder_frame: Default::default(),
            usage_signal: Default::default(),
            worktree_attach: Default::default(),
        }
    }

    pub fn apply_detach_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(1024))
    }
}

/// PaneViewer215 keeps the state for one layout (생성된 픽스처 215).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneViewer215 {
    pub usage_worktree: Vec<u8>,
    pub viewer_layout: u64,
    pub layout_resize: Option<String>,
    pub layout_detach: bool,
    pub agent_branch: usize,
}

impl PaneViewer215 {
    pub fn new() -> Self {
        Self {
            usage_worktree: Default::default(),
            viewer_layout: Default::default(),
            layout_resize: Default::default(),
            layout_detach: Default::default(),
            agent_branch: Default::default(),
        }
    }

    pub fn apply_pane_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(7168))
    }
}

/// BranchSocket216 keeps the state for one tail (생성된 픽스처 216).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchSocket216 {
    pub signal_resize: Vec<u8>,
    pub usage_attach: usize,
    pub frame_viewer: Option<String>,
    pub worktree_holder: String,
    pub branch_signal: u64,
    pub attach_pane: u32,
}

impl BranchSocket216 {
    pub fn new() -> Self {
        Self {
            signal_resize: Default::default(),
            usage_attach: Default::default(),
            frame_viewer: Default::default(),
            worktree_holder: Default::default(),
            branch_signal: Default::default(),
            attach_pane: Default::default(),
        }
    }

    pub fn apply_branch_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(7168))
    }
}

/// SocketWorktree217 keeps the state for one viewer (생성된 픽스처 217).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketWorktree217 {
    pub frame_holder: String,
    pub tail_viewer: u64,
    pub worktree_detach: u32,
    pub resize_detach: bool,
    pub frame_branch: Option<String>,
}

impl SocketWorktree217 {
    pub fn new() -> Self {
        Self {
            frame_holder: Default::default(),
            tail_viewer: Default::default(),
            worktree_detach: Default::default(),
            resize_detach: Default::default(),
            frame_branch: Default::default(),
        }
    }

    pub fn apply_socket_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(9216))
    }
}

/// ViewerWorktree218 keeps the state for one socket (생성된 픽스처 218).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerWorktree218 {
    pub tail_frame: u64,
    pub usage_branch: u64,
    pub usage_session: u64,
    pub layout_attach: Vec<u8>,
}

impl ViewerWorktree218 {
    pub fn new() -> Self {
        Self {
            tail_frame: Default::default(),
            usage_branch: Default::default(),
            usage_session: Default::default(),
            layout_attach: Default::default(),
        }
    }

    pub fn apply_viewer_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(8192))
    }
}

/// FrameTail219 keeps the state for one socket (생성된 픽스처 219).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameTail219 {
    pub pane_tail: u32,
    pub pane_viewer: PathBuf,
    pub layout_tail: String,
    pub worktree_branch: Vec<u8>,
    pub branch_viewer: String,
}

impl FrameTail219 {
    pub fn new() -> Self {
        Self {
            pane_tail: Default::default(),
            pane_viewer: Default::default(),
            layout_tail: Default::default(),
            worktree_branch: Default::default(),
            branch_viewer: Default::default(),
        }
    }

    pub fn apply_frame_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(5120))
    }
}

/// SessionLayout220 keeps the state for one attach (생성된 픽스처 220).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionLayout220 {
    pub session_resize: bool,
    pub attach_agent: u64,
    pub viewer_usage: u64,
    pub layout_socket: Option<String>,
}

impl SessionLayout220 {
    pub fn new() -> Self {
        Self {
            session_resize: Default::default(),
            attach_agent: Default::default(),
            viewer_usage: Default::default(),
            layout_socket: Default::default(),
        }
    }

    pub fn apply_session_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(1024))
    }
}

/// UsageViewer221 keeps the state for one holder (생성된 픽스처 221).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageViewer221 {
    pub viewer_pane: PathBuf,
    pub frame_socket: PathBuf,
    pub detach_layout: Vec<u8>,
    pub socket_pane: Option<String>,
    pub agent_frame: String,
}

impl UsageViewer221 {
    pub fn new() -> Self {
        Self {
            viewer_pane: Default::default(),
            frame_socket: Default::default(),
            detach_layout: Default::default(),
            socket_pane: Default::default(),
            agent_frame: Default::default(),
        }
    }

    pub fn apply_usage_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy session cannot grow memory.
        Ok(total.min(8192))
    }
}

/// SocketResize222 keeps the state for one usage (생성된 픽스처 222).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketResize222 {
    pub viewer_layout: bool,
    pub session_detach: u32,
    pub holder_agent: String,
    pub attach_session: bool,
}

impl SocketResize222 {
    pub fn new() -> Self {
        Self {
            viewer_layout: Default::default(),
            session_detach: Default::default(),
            holder_agent: Default::default(),
            attach_session: Default::default(),
        }
    }

    pub fn apply_socket_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(6144))
    }
}

/// UsageFrame223 keeps the state for one branch (생성된 픽스처 223).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageFrame223 {
    pub pane_usage: usize,
    pub usage_socket: u32,
    pub detach_resize: u64,
}

impl UsageFrame223 {
    pub fn new() -> Self {
        Self {
            pane_usage: Default::default(),
            usage_socket: Default::default(),
            detach_resize: Default::default(),
        }
    }

    pub fn apply_usage_frame(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_frame".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_frame chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(3072))
    }
}

/// UsageResize224 keeps the state for one attach (생성된 픽스처 224).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageResize224 {
    pub signal_pane: Vec<u8>,
    pub branch_tail: usize,
    pub layout_viewer: bool,
    pub resize_layout: Vec<u8>,
    pub viewer_branch: u32,
    pub socket_usage: bool,
}

impl UsageResize224 {
    pub fn new() -> Self {
        Self {
            signal_pane: Default::default(),
            branch_tail: Default::default(),
            layout_viewer: Default::default(),
            resize_layout: Default::default(),
            viewer_branch: Default::default(),
            socket_usage: Default::default(),
        }
    }

    pub fn apply_usage_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(3072))
    }
}

/// AttachHolder225 keeps the state for one branch (생성된 픽스처 225).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachHolder225 {
    pub session_pane: String,
    pub resize_session: u32,
    pub holder_tail: u32,
    pub socket_detach: u64,
}

impl AttachHolder225 {
    pub fn new() -> Self {
        Self {
            session_pane: Default::default(),
            resize_session: Default::default(),
            holder_tail: Default::default(),
            socket_detach: Default::default(),
        }
    }

    pub fn apply_attach_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(9216))
    }
}

/// DetachTail226 keeps the state for one detach (생성된 픽스처 226).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachTail226 {
    pub session_layout: String,
    pub usage_socket: u64,
    pub layout_worktree: usize,
    pub socket_tail: PathBuf,
}

impl DetachTail226 {
    pub fn new() -> Self {
        Self {
            session_layout: Default::default(),
            usage_socket: Default::default(),
            layout_worktree: Default::default(),
            socket_tail: Default::default(),
        }
    }

    pub fn apply_detach_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SignalHolder227 keeps the state for one tail (생성된 픽스처 227).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalHolder227 {
    pub tail_usage: PathBuf,
    pub signal_worktree: usize,
    pub layout_detach: PathBuf,
    pub resize_pane: String,
    pub tail_session: Option<String>,
    pub tail_branch: u32,
}

impl SignalHolder227 {
    pub fn new() -> Self {
        Self {
            tail_usage: Default::default(),
            signal_worktree: Default::default(),
            layout_detach: Default::default(),
            resize_pane: Default::default(),
            tail_session: Default::default(),
            tail_branch: Default::default(),
        }
    }

    pub fn apply_signal_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SessionSignal228 keeps the state for one agent (생성된 픽스처 228).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSignal228 {
    pub pane_socket: String,
    pub tail_resize: u32,
    pub attach_frame: u32,
    pub frame_tail: u32,
    pub signal_resize: u64,
    pub layout_holder: usize,
}

impl SessionSignal228 {
    pub fn new() -> Self {
        Self {
            pane_socket: Default::default(),
            tail_resize: Default::default(),
            attach_frame: Default::default(),
            frame_tail: Default::default(),
            signal_resize: Default::default(),
            layout_holder: Default::default(),
        }
    }

    pub fn apply_session_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(2048))
    }
}

/// ResizeDetach229 keeps the state for one detach (생성된 픽스처 229).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeDetach229 {
    pub holder_attach: u32,
    pub holder_viewer: u64,
    pub pane_branch: bool,
}

impl ResizeDetach229 {
    pub fn new() -> Self {
        Self {
            holder_attach: Default::default(),
            holder_viewer: Default::default(),
            pane_branch: Default::default(),
        }
    }

    pub fn apply_resize_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SocketSession230 keeps the state for one holder (생성된 픽스처 230).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketSession230 {
    pub detach_layout: u64,
    pub socket_branch: Option<String>,
    pub layout_worktree: u64,
    pub usage_branch: u64,
}

impl SocketSession230 {
    pub fn new() -> Self {
        Self {
            detach_layout: Default::default(),
            socket_branch: Default::default(),
            layout_worktree: Default::default(),
            usage_branch: Default::default(),
        }
    }

    pub fn apply_socket_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(2048))
    }
}

/// HolderAgent231 keeps the state for one detach (생성된 픽스처 231).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderAgent231 {
    pub worktree_frame: bool,
    pub frame_tail: Vec<u8>,
    pub socket_session: u64,
    pub holder_session: u64,
    pub socket_viewer: Option<String>,
}

impl HolderAgent231 {
    pub fn new() -> Self {
        Self {
            worktree_frame: Default::default(),
            frame_tail: Default::default(),
            socket_session: Default::default(),
            holder_session: Default::default(),
            socket_viewer: Default::default(),
        }
    }

    pub fn apply_holder_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(4096))
    }
}

/// HolderDetach232 keeps the state for one detach (생성된 픽스처 232).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderDetach232 {
    pub pane_usage: u32,
    pub frame_attach: Option<String>,
    pub pane_holder: bool,
}

impl HolderDetach232 {
    pub fn new() -> Self {
        Self {
            pane_usage: Default::default(),
            frame_attach: Default::default(),
            pane_holder: Default::default(),
        }
    }

    pub fn apply_holder_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy viewer cannot grow memory.
        Ok(total.min(3072))
    }
}

/// ViewerResize233 keeps the state for one branch (생성된 픽스처 233).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerResize233 {
    pub usage_session: Vec<u8>,
    pub resize_pane: usize,
    pub detach_holder: PathBuf,
    pub branch_frame: String,
    pub session_socket: u32,
}

impl ViewerResize233 {
    pub fn new() -> Self {
        Self {
            usage_session: Default::default(),
            resize_pane: Default::default(),
            detach_holder: Default::default(),
            branch_frame: Default::default(),
            session_socket: Default::default(),
        }
    }

    pub fn apply_viewer_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy tail cannot grow memory.
        Ok(total.min(9216))
    }
}

/// UsageDetach234 keeps the state for one detach (생성된 픽스처 234).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageDetach234 {
    pub session_resize: String,
    pub branch_resize: u64,
    pub agent_pane: u32,
    pub branch_socket: Vec<u8>,
    pub usage_pane: u64,
}

impl UsageDetach234 {
    pub fn new() -> Self {
        Self {
            session_resize: Default::default(),
            branch_resize: Default::default(),
            agent_pane: Default::default(),
            branch_socket: Default::default(),
            usage_pane: Default::default(),
        }
    }

    pub fn apply_usage_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// PaneBranch235 keeps the state for one agent (생성된 픽스처 235).
#[derive(Debug, Clone, PartialEq)]
pub struct PaneBranch235 {
    pub attach_detach: u64,
    pub socket_layout: bool,
    pub session_usage: bool,
    pub attach_usage: u64,
}

impl PaneBranch235 {
    pub fn new() -> Self {
        Self {
            attach_detach: Default::default(),
            socket_layout: Default::default(),
            session_usage: Default::default(),
            attach_usage: Default::default(),
        }
    }

    pub fn apply_pane_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "pane_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip pane_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy detach cannot grow memory.
        Ok(total.min(3072))
    }
}

/// WorktreeResize236 keeps the state for one session (생성된 픽스처 236).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreeResize236 {
    pub tail_agent: bool,
    pub session_pane: String,
    pub viewer_worktree: usize,
    pub holder_worktree: u64,
    pub resize_frame: u64,
    pub holder_usage: u64,
}

impl WorktreeResize236 {
    pub fn new() -> Self {
        Self {
            tail_agent: Default::default(),
            session_pane: Default::default(),
            viewer_worktree: Default::default(),
            holder_worktree: Default::default(),
            resize_frame: Default::default(),
            holder_usage: Default::default(),
        }
    }

    pub fn apply_worktree_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip worktree_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(6144))
    }
}

/// HolderSignal237 keeps the state for one attach (생성된 픽스처 237).
#[derive(Debug, Clone, PartialEq)]
pub struct HolderSignal237 {
    pub signal_branch: bool,
    pub detach_holder: u64,
    pub viewer_frame: Option<String>,
}

impl HolderSignal237 {
    pub fn new() -> Self {
        Self {
            signal_branch: Default::default(),
            detach_holder: Default::default(),
            viewer_frame: Default::default(),
        }
    }

    pub fn apply_holder_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "holder_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip holder_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(8192))
    }
}

/// LayoutAttach238 keeps the state for one agent (생성된 픽스처 238).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutAttach238 {
    pub branch_agent: String,
    pub session_socket: String,
    pub layout_attach: String,
    pub usage_branch: Vec<u8>,
    pub viewer_worktree: u32,
    pub socket_pane: u64,
}

impl LayoutAttach238 {
    pub fn new() -> Self {
        Self {
            branch_agent: Default::default(),
            session_socket: Default::default(),
            layout_attach: Default::default(),
            usage_branch: Default::default(),
            viewer_worktree: Default::default(),
            socket_pane: Default::default(),
        }
    }

    pub fn apply_layout_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(5120))
    }
}

/// AgentSession239 keeps the state for one frame (생성된 픽스처 239).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentSession239 {
    pub signal_pane: u32,
    pub resize_frame: u64,
    pub tail_session: u64,
    pub worktree_session: bool,
}

impl AgentSession239 {
    pub fn new() -> Self {
        Self {
            signal_pane: Default::default(),
            resize_frame: Default::default(),
            tail_session: Default::default(),
            worktree_session: Default::default(),
        }
    }

    pub fn apply_agent_session(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_session".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_session chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(6144))
    }
}

/// AgentHolder240 keeps the state for one tail (생성된 픽스처 240).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentHolder240 {
    pub viewer_agent: Vec<u8>,
    pub agent_viewer: u64,
    pub tail_detach: usize,
    pub worktree_resize: Option<String>,
    pub session_layout: String,
}

impl AgentHolder240 {
    pub fn new() -> Self {
        Self {
            viewer_agent: Default::default(),
            agent_viewer: Default::default(),
            tail_detach: Default::default(),
            worktree_resize: Default::default(),
            session_layout: Default::default(),
        }
    }

    pub fn apply_agent_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(6144))
    }
}

/// TailBranch241 keeps the state for one holder (생성된 픽스처 241).
#[derive(Debug, Clone, PartialEq)]
pub struct TailBranch241 {
    pub viewer_attach: u32,
    pub pane_signal: Option<String>,
    pub usage_layout: bool,
    pub session_tail: PathBuf,
    pub signal_pane: u64,
    pub detach_viewer: PathBuf,
}

impl TailBranch241 {
    pub fn new() -> Self {
        Self {
            viewer_attach: Default::default(),
            pane_signal: Default::default(),
            usage_layout: Default::default(),
            session_tail: Default::default(),
            signal_pane: Default::default(),
            detach_viewer: Default::default(),
        }
    }

    pub fn apply_tail_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(2048))
    }
}

/// SignalTail242 keeps the state for one branch (생성된 픽스처 242).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalTail242 {
    pub tail_socket: PathBuf,
    pub pane_signal: String,
    pub holder_frame: Vec<u8>,
    pub detach_tail: String,
}

impl SignalTail242 {
    pub fn new() -> Self {
        Self {
            tail_socket: Default::default(),
            pane_signal: Default::default(),
            holder_frame: Default::default(),
            detach_tail: Default::default(),
        }
    }

    pub fn apply_signal_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(2048))
    }
}

/// TailSignal243 keeps the state for one holder (생성된 픽스처 243).
#[derive(Debug, Clone, PartialEq)]
pub struct TailSignal243 {
    pub resize_pane: u32,
    pub attach_viewer: u32,
    pub tail_viewer: usize,
    pub branch_layout: u64,
}

impl TailSignal243 {
    pub fn new() -> Self {
        Self {
            resize_pane: Default::default(),
            attach_viewer: Default::default(),
            tail_viewer: Default::default(),
            branch_layout: Default::default(),
        }
    }

    pub fn apply_tail_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy signal cannot grow memory.
        Ok(total.min(5120))
    }
}

/// DetachSignal244 keeps the state for one signal (생성된 픽스처 244).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachSignal244 {
    pub frame_pane: PathBuf,
    pub branch_pane: String,
    pub viewer_branch: Vec<u8>,
    pub holder_pane: PathBuf,
    pub signal_frame: usize,
    pub session_branch: u32,
}

impl DetachSignal244 {
    pub fn new() -> Self {
        Self {
            frame_pane: Default::default(),
            branch_pane: Default::default(),
            viewer_branch: Default::default(),
            holder_pane: Default::default(),
            signal_frame: Default::default(),
            session_branch: Default::default(),
        }
    }

    pub fn apply_detach_signal(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_signal".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_signal chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(9216))
    }
}

/// TailResize245 keeps the state for one pane (생성된 픽스처 245).
#[derive(Debug, Clone, PartialEq)]
pub struct TailResize245 {
    pub frame_branch: Vec<u8>,
    pub frame_socket: Vec<u8>,
    pub pane_attach: Vec<u8>,
    pub agent_usage: String,
    pub session_worktree: PathBuf,
    pub holder_tail: String,
}

impl TailResize245 {
    pub fn new() -> Self {
        Self {
            frame_branch: Default::default(),
            frame_socket: Default::default(),
            pane_attach: Default::default(),
            agent_usage: Default::default(),
            session_worktree: Default::default(),
            holder_tail: Default::default(),
        }
    }

    pub fn apply_tail_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "tail_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip tail_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(8192))
    }
}

/// FrameAttach246 keeps the state for one tail (생성된 픽스처 246).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameAttach246 {
    pub worktree_usage: Vec<u8>,
    pub socket_pane: Option<String>,
    pub session_branch: usize,
    pub session_agent: PathBuf,
}

impl FrameAttach246 {
    pub fn new() -> Self {
        Self {
            worktree_usage: Default::default(),
            socket_pane: Default::default(),
            session_branch: Default::default(),
            session_agent: Default::default(),
        }
    }

    pub fn apply_frame_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(8192))
    }
}

/// UsageViewer247 keeps the state for one usage (생성된 픽스처 247).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageViewer247 {
    pub socket_worktree: String,
    pub socket_attach: PathBuf,
    pub socket_frame: PathBuf,
    pub viewer_layout: Vec<u8>,
    pub pane_socket: usize,
    pub branch_socket: u32,
}

impl UsageViewer247 {
    pub fn new() -> Self {
        Self {
            socket_worktree: Default::default(),
            socket_attach: Default::default(),
            socket_frame: Default::default(),
            viewer_layout: Default::default(),
            pane_socket: Default::default(),
            branch_socket: Default::default(),
        }
    }

    pub fn apply_usage_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SessionHolder248 keeps the state for one pane (생성된 픽스처 248).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionHolder248 {
    pub detach_tail: Option<String>,
    pub frame_signal: String,
    pub layout_frame: Option<String>,
    pub frame_detach: usize,
    pub frame_worktree: Vec<u8>,
}

impl SessionHolder248 {
    pub fn new() -> Self {
        Self {
            detach_tail: Default::default(),
            frame_signal: Default::default(),
            layout_frame: Default::default(),
            frame_detach: Default::default(),
            frame_worktree: Default::default(),
        }
    }

    pub fn apply_session_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// AttachHolder249 keeps the state for one attach (생성된 픽스처 249).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachHolder249 {
    pub detach_resize: Option<String>,
    pub viewer_detach: String,
    pub frame_usage: bool,
}

impl AttachHolder249 {
    pub fn new() -> Self {
        Self {
            detach_resize: Default::default(),
            viewer_detach: Default::default(),
            frame_usage: Default::default(),
        }
    }

    pub fn apply_attach_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(1024))
    }
}

/// AttachDetach250 keeps the state for one resize (생성된 픽스처 250).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachDetach250 {
    pub session_detach: bool,
    pub holder_frame: usize,
    pub frame_socket: u64,
}

impl AttachDetach250 {
    pub fn new() -> Self {
        Self {
            session_detach: Default::default(),
            holder_frame: Default::default(),
            frame_socket: Default::default(),
        }
    }

    pub fn apply_attach_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "attach_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip attach_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(9216))
    }
}

/// LayoutTail251 keeps the state for one tail (생성된 픽스처 251).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutTail251 {
    pub signal_branch: Vec<u8>,
    pub socket_signal: u64,
    pub viewer_worktree: Option<String>,
    pub agent_attach: bool,
}

impl LayoutTail251 {
    pub fn new() -> Self {
        Self {
            signal_branch: Default::default(),
            socket_signal: Default::default(),
            viewer_worktree: Default::default(),
            agent_attach: Default::default(),
        }
    }

    pub fn apply_layout_tail(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_tail".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_tail chunk"),
            }
        }
        // Keep the counter bounded so a noisy attach cannot grow memory.
        Ok(total.min(6144))
    }
}

/// ViewerBranch252 keeps the state for one branch (생성된 픽스처 252).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerBranch252 {
    pub pane_worktree: PathBuf,
    pub socket_branch: Vec<u8>,
    pub session_tail: PathBuf,
}

impl ViewerBranch252 {
    pub fn new() -> Self {
        Self {
            pane_worktree: Default::default(),
            socket_branch: Default::default(),
            session_tail: Default::default(),
        }
    }

    pub fn apply_viewer_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(8192))
    }
}

/// BranchResize253 keeps the state for one usage (생성된 픽스처 253).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchResize253 {
    pub attach_pane: String,
    pub attach_socket: usize,
    pub tail_agent: Vec<u8>,
    pub resize_branch: PathBuf,
}

impl BranchResize253 {
    pub fn new() -> Self {
        Self {
            attach_pane: Default::default(),
            attach_socket: Default::default(),
            tail_agent: Default::default(),
            resize_branch: Default::default(),
        }
    }

    pub fn apply_branch_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy frame cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SocketDetach254 keeps the state for one branch (생성된 픽스처 254).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketDetach254 {
    pub layout_session: usize,
    pub resize_worktree: Option<String>,
    pub holder_tail: PathBuf,
    pub branch_worktree: Vec<u8>,
    pub usage_signal: Option<String>,
}

impl SocketDetach254 {
    pub fn new() -> Self {
        Self {
            layout_session: Default::default(),
            resize_worktree: Default::default(),
            holder_tail: Default::default(),
            branch_worktree: Default::default(),
            usage_signal: Default::default(),
        }
    }

    pub fn apply_socket_detach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_detach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_detach chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(8192))
    }
}

/// SessionBranch255 keeps the state for one viewer (생성된 픽스처 255).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionBranch255 {
    pub resize_agent: u64,
    pub worktree_attach: String,
    pub tail_usage: String,
    pub usage_resize: bool,
}

impl SessionBranch255 {
    pub fn new() -> Self {
        Self {
            resize_agent: Default::default(),
            worktree_attach: Default::default(),
            tail_usage: Default::default(),
            usage_resize: Default::default(),
        }
    }

    pub fn apply_session_branch(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_branch".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_branch chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(2048))
    }
}

/// DetachAttach256 keeps the state for one agent (생성된 픽스처 256).
#[derive(Debug, Clone, PartialEq)]
pub struct DetachAttach256 {
    pub socket_detach: u32,
    pub attach_usage: bool,
    pub session_pane: u32,
}

impl DetachAttach256 {
    pub fn new() -> Self {
        Self {
            socket_detach: Default::default(),
            attach_usage: Default::default(),
            session_pane: Default::default(),
        }
    }

    pub fn apply_detach_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "detach_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip detach_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(4096))
    }
}

/// SessionHolder257 keeps the state for one branch (생성된 픽스처 257).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionHolder257 {
    pub agent_frame: String,
    pub session_signal: u64,
    pub holder_detach: u64,
    pub socket_holder: PathBuf,
}

impl SessionHolder257 {
    pub fn new() -> Self {
        Self {
            agent_frame: Default::default(),
            session_signal: Default::default(),
            holder_detach: Default::default(),
            socket_holder: Default::default(),
        }
    }

    pub fn apply_session_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(9216))
    }
}

/// UsageAgent258 keeps the state for one frame (생성된 픽스처 258).
#[derive(Debug, Clone, PartialEq)]
pub struct UsageAgent258 {
    pub attach_usage: PathBuf,
    pub viewer_agent: u32,
    pub holder_frame: usize,
    pub viewer_pane: u64,
    pub pane_usage: bool,
}

impl UsageAgent258 {
    pub fn new() -> Self {
        Self {
            attach_usage: Default::default(),
            viewer_agent: Default::default(),
            holder_frame: Default::default(),
            viewer_pane: Default::default(),
            pane_usage: Default::default(),
        }
    }

    pub fn apply_usage_agent(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "usage_agent".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip usage_agent chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(6144))
    }
}

/// SignalHolder259 keeps the state for one layout (생성된 픽스처 259).
#[derive(Debug, Clone, PartialEq)]
pub struct SignalHolder259 {
    pub pane_resize: usize,
    pub attach_socket: bool,
    pub session_layout: bool,
    pub holder_resize: PathBuf,
}

impl SignalHolder259 {
    pub fn new() -> Self {
        Self {
            pane_resize: Default::default(),
            attach_socket: Default::default(),
            session_layout: Default::default(),
            holder_resize: Default::default(),
        }
    }

    pub fn apply_signal_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "signal_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip signal_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy holder cannot grow memory.
        Ok(total.min(3072))
    }
}

/// SocketResize260 keeps the state for one attach (생성된 픽스처 260).
#[derive(Debug, Clone, PartialEq)]
pub struct SocketResize260 {
    pub detach_resize: String,
    pub holder_attach: PathBuf,
    pub attach_holder: u32,
    pub socket_detach: String,
    pub layout_attach: PathBuf,
    pub tail_resize: bool,
}

impl SocketResize260 {
    pub fn new() -> Self {
        Self {
            detach_resize: Default::default(),
            holder_attach: Default::default(),
            attach_holder: Default::default(),
            socket_detach: Default::default(),
            layout_attach: Default::default(),
            tail_resize: Default::default(),
        }
    }

    pub fn apply_socket_resize(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "socket_resize".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip socket_resize chunk"),
            }
        }
        // Keep the counter bounded so a noisy branch cannot grow memory.
        Ok(total.min(1024))
    }
}

/// SessionLayout261 keeps the state for one socket (생성된 픽스처 261).
#[derive(Debug, Clone, PartialEq)]
pub struct SessionLayout261 {
    pub tail_viewer: bool,
    pub socket_branch: PathBuf,
    pub socket_detach: usize,
}

impl SessionLayout261 {
    pub fn new() -> Self {
        Self {
            tail_viewer: Default::default(),
            socket_branch: Default::default(),
            socket_detach: Default::default(),
        }
    }

    pub fn apply_session_layout(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "session_layout".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip session_layout chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(5120))
    }
}

/// FrameHolder262 keeps the state for one holder (생성된 픽스처 262).
#[derive(Debug, Clone, PartialEq)]
pub struct FrameHolder262 {
    pub tail_signal: Vec<u8>,
    pub worktree_socket: Vec<u8>,
    pub worktree_session: Vec<u8>,
}

impl FrameHolder262 {
    pub fn new() -> Self {
        Self {
            tail_signal: Default::default(),
            worktree_socket: Default::default(),
            worktree_session: Default::default(),
        }
    }

    pub fn apply_frame_holder(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_holder".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_holder chunk"),
            }
        }
        // Keep the counter bounded so a noisy worktree cannot grow memory.
        Ok(total.min(1024))
    }
}

/// BranchViewer263 keeps the state for one holder (생성된 픽스처 263).
#[derive(Debug, Clone, PartialEq)]
pub struct BranchViewer263 {
    pub frame_holder: String,
    pub detach_session: String,
    pub branch_pane: Vec<u8>,
    pub signal_viewer: bool,
}

impl BranchViewer263 {
    pub fn new() -> Self {
        Self {
            frame_holder: Default::default(),
            detach_session: Default::default(),
            branch_pane: Default::default(),
            signal_viewer: Default::default(),
        }
    }

    pub fn apply_branch_viewer(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "branch_viewer".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip branch_viewer chunk"),
            }
        }
        // Keep the counter bounded so a noisy layout cannot grow memory.
        Ok(total.min(2048))
    }
}

/// ResizeSocket264 keeps the state for one frame (생성된 픽스처 264).
#[derive(Debug, Clone, PartialEq)]
pub struct ResizeSocket264 {
    pub holder_frame: String,
    pub detach_agent: PathBuf,
    pub attach_resize: Vec<u8>,
    pub detach_resize: Vec<u8>,
    pub pane_signal: PathBuf,
    pub holder_branch: bool,
}

impl ResizeSocket264 {
    pub fn new() -> Self {
        Self {
            holder_frame: Default::default(),
            detach_agent: Default::default(),
            attach_resize: Default::default(),
            detach_resize: Default::default(),
            pane_signal: Default::default(),
            holder_branch: Default::default(),
        }
    }

    pub fn apply_resize_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "resize_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip resize_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy pane cannot grow memory.
        Ok(total.min(9216))
    }
}

/// FramePane265 keeps the state for one attach (생성된 픽스처 265).
#[derive(Debug, Clone, PartialEq)]
pub struct FramePane265 {
    pub pane_frame: u64,
    pub branch_socket: u64,
    pub frame_socket: u64,
    pub pane_session: bool,
    pub frame_viewer: u64,
    pub holder_agent: usize,
}

impl FramePane265 {
    pub fn new() -> Self {
        Self {
            pane_frame: Default::default(),
            branch_socket: Default::default(),
            frame_socket: Default::default(),
            pane_session: Default::default(),
            frame_viewer: Default::default(),
            holder_agent: Default::default(),
        }
    }

    pub fn apply_frame_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "frame_pane".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip frame_pane chunk"),
            }
        }
        // Keep the counter bounded so a noisy agent cannot grow memory.
        Ok(total.min(4096))
    }
}

/// AgentSocket266 keeps the state for one frame (생성된 픽스처 266).
#[derive(Debug, Clone, PartialEq)]
pub struct AgentSocket266 {
    pub branch_agent: u64,
    pub tail_signal: u64,
    pub holder_frame: Option<String>,
    pub signal_layout: usize,
    pub worktree_resize: PathBuf,
    pub resize_usage: String,
}

impl AgentSocket266 {
    pub fn new() -> Self {
        Self {
            branch_agent: Default::default(),
            tail_signal: Default::default(),
            holder_frame: Default::default(),
            signal_layout: Default::default(),
            worktree_resize: Default::default(),
            resize_usage: Default::default(),
        }
    }

    pub fn apply_agent_socket(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "agent_socket".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip agent_socket chunk"),
            }
        }
        // Keep the counter bounded so a noisy socket cannot grow memory.
        Ok(total.min(8192))
    }
}

/// LayoutAttach267 keeps the state for one tail (생성된 픽스처 267).
#[derive(Debug, Clone, PartialEq)]
pub struct LayoutAttach267 {
    pub tail_session: bool,
    pub signal_attach: usize,
    pub branch_agent: usize,
    pub branch_signal: String,
    pub attach_session: u32,
}

impl LayoutAttach267 {
    pub fn new() -> Self {
        Self {
            tail_session: Default::default(),
            signal_attach: Default::default(),
            branch_agent: Default::default(),
            branch_signal: Default::default(),
            attach_session: Default::default(),
        }
    }

    pub fn apply_layout_attach(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "layout_attach".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip layout_attach chunk"),
            }
        }
        // Keep the counter bounded so a noisy usage cannot grow memory.
        Ok(total.min(1024))
    }
}

/// ViewerWorktree268 keeps the state for one usage (생성된 픽스처 268).
#[derive(Debug, Clone, PartialEq)]
pub struct ViewerWorktree268 {
    pub pane_agent: String,
    pub branch_attach: bool,
    pub usage_frame: Vec<u8>,
}

impl ViewerWorktree268 {
    pub fn new() -> Self {
        Self {
            pane_agent: Default::default(),
            branch_attach: Default::default(),
            usage_frame: Default::default(),
        }
    }

    pub fn apply_viewer_worktree(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "viewer_worktree".to_owned() });
            }
            match chunk.trim().parse::<u64>() {
                Ok(value) if value % 2 == 0 => total += value as usize,
                Ok(value) => total = total.saturating_sub(value as usize),
                Err(error) => tracing::warn!(%error, "skip viewer_worktree chunk"),
            }
        }
        // Keep the counter bounded so a noisy resize cannot grow memory.
        Ok(total.min(7168))
    }
}

/// WorktreePane269 keeps the state for one resize (생성된 픽스처 269).
#[derive(Debug, Clone, PartialEq)]
pub struct WorktreePane269 {
    pub session_detach: Option<String>,
    pub tail_attach: u32,
    pub agent_resize: usize,
    pub worktree_frame: Vec<u8>,
}

impl WorktreePane269 {
    pub fn new() -> Self {
        Self {
            session_detach: Default::default(),
            tail_attach: Default::default(),
            agent_resize: Default::default(),
            worktree_frame: Default::default(),
        }
    }

    pub fn apply_worktree_pane(&mut self, input: &str, limit: usize) -> Result<usize, Error> {
        let mut total = 0usize;
        for (index, chunk) in input.split(',').enumerate() {
            if index >= limit {
                return Err(Error::Limit { index, name: "worktree_pane".to_owned() });
