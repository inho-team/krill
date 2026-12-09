//! Conversions between core bot types and their wire forms.

use krill_core::bots::registry::{Bot, BotAgent, BotRole};
use krill_core::bots::tickets::{EventKind, Priority, Ticket, TicketEvent, TicketStatus};
use krill_protocol::bots::{
    WireBot, WireBotAgent, WireBotRole, WireEventKind, WirePriority, WireTicket, WireTicketEvent,
    WireTicketStatus,
};

pub(crate) const fn core_role(role: WireBotRole) -> BotRole {
    match role {
        WireBotRole::Secretary => BotRole::Secretary,
        WireBotRole::Member => BotRole::Member,
    }
}

pub(crate) const fn wire_role(role: BotRole) -> WireBotRole {
    match role {
        BotRole::Secretary => WireBotRole::Secretary,
        BotRole::Member => WireBotRole::Member,
    }
}

pub(crate) const fn wire_agent(agent: BotAgent) -> WireBotAgent {
    match agent {
        BotAgent::Claude => WireBotAgent::Claude,
        BotAgent::Codex => WireBotAgent::Codex,
    }
}

pub(crate) const fn core_agent(agent: WireBotAgent) -> BotAgent {
    match agent {
        WireBotAgent::Claude => BotAgent::Claude,
        WireBotAgent::Codex => BotAgent::Codex,
    }
}

pub(crate) fn wire_bot(bot: Bot) -> WireBot {
    WireBot {
        id: bot.id,
        name: bot.name,
        display_name: bot.display_name,
        role: wire_role(bot.role),
        agent: wire_agent(bot.agent),
        model: bot.model,
        home: bot.home,
        home_terminal: bot.home_terminal,
        home_session: bot.home_session,
        env: bot.env,
        created_at: bot.created_at,
        archived_at: bot.archived_at,
    }
}

pub(crate) const fn core_status(status: WireTicketStatus) -> TicketStatus {
    match status {
        WireTicketStatus::Open => TicketStatus::Open,
        WireTicketStatus::InProgress => TicketStatus::InProgress,
        WireTicketStatus::Blocked => TicketStatus::Blocked,
        WireTicketStatus::Done => TicketStatus::Done,
        WireTicketStatus::Cancelled => TicketStatus::Cancelled,
    }
}

const fn wire_status(status: TicketStatus) -> WireTicketStatus {
    match status {
        TicketStatus::Open => WireTicketStatus::Open,
        TicketStatus::InProgress => WireTicketStatus::InProgress,
        TicketStatus::Blocked => WireTicketStatus::Blocked,
        TicketStatus::Done => WireTicketStatus::Done,
        TicketStatus::Cancelled => WireTicketStatus::Cancelled,
    }
}

pub(crate) const fn core_priority(priority: WirePriority) -> Priority {
    match priority {
        WirePriority::Low => Priority::Low,
        WirePriority::Normal => Priority::Normal,
        WirePriority::High => Priority::High,
    }
}

const fn wire_priority(priority: Priority) -> WirePriority {
    match priority {
        Priority::Low => WirePriority::Low,
        Priority::Normal => WirePriority::Normal,
        Priority::High => WirePriority::High,
    }
}

const fn wire_event_kind(kind: EventKind) -> WireEventKind {
    match kind {
        EventKind::Comment => WireEventKind::Comment,
        EventKind::Status => WireEventKind::Status,
        EventKind::Assign => WireEventKind::Assign,
        EventKind::Watch => WireEventKind::Watch,
        EventKind::Edit => WireEventKind::Edit,
    }
}

pub(crate) fn wire_ticket(ticket: Ticket) -> WireTicket {
    WireTicket {
        id: ticket.id,
        title: ticket.title,
        body: ticket.body,
        status: wire_status(ticket.status),
        assignee: ticket.assignee.map(|party| party.to_string()),
        created_by: ticket.created_by.to_string(),
        due_at: ticket.due_at,
        priority: wire_priority(ticket.priority),
        blocked_reason: ticket.blocked_reason,
        watchers: ticket.watchers.iter().map(ToString::to_string).collect(),
        created_at: ticket.created_at,
        updated_at: ticket.updated_at,
        closed_at: ticket.closed_at,
    }
}

pub(crate) fn wire_ticket_event(event: TicketEvent) -> WireTicketEvent {
    WireTicketEvent {
        id: event.id,
        ticket_id: event.ticket_id,
        at: event.at,
        actor: event.actor.to_string(),
        kind: wire_event_kind(event.kind),
        body: event.body,
        from: event.from,
        to: event.to,
    }
}
