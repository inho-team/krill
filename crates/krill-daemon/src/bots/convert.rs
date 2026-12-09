//! Conversions between core bot types and their wire forms.

use krill_core::bots::agenda::{AgendaItem, AgendaKind};
use krill_core::bots::inbox::{InboxItem, InboxKind};
use krill_core::bots::registry::{Bot, BotAgent, BotRole};
use krill_core::bots::tickets::{EventKind, Priority, Ticket, TicketEvent, TicketStatus};
use krill_protocol::bots::{
    WireAgendaItem, WireAgendaKind, WireBot, WireBotAgent, WireBotRole, WireEventKind,
    WireInboxItem, WireInboxKind, WirePriority, WireTicket, WireTicketEvent, WireTicketStatus,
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

pub(crate) const fn core_agenda_kind(kind: WireAgendaKind) -> AgendaKind {
    match kind {
        WireAgendaKind::Event => AgendaKind::Event,
        WireAgendaKind::Deadline => AgendaKind::Deadline,
        WireAgendaKind::Reminder => AgendaKind::Reminder,
    }
}

const fn wire_agenda_kind(kind: AgendaKind) -> WireAgendaKind {
    match kind {
        AgendaKind::Event => WireAgendaKind::Event,
        AgendaKind::Deadline => WireAgendaKind::Deadline,
        AgendaKind::Reminder => WireAgendaKind::Reminder,
    }
}

pub(crate) fn wire_agenda_item(item: AgendaItem) -> WireAgendaItem {
    WireAgendaItem {
        id: item.id,
        title: item.title,
        kind: wire_agenda_kind(item.kind),
        starts_at: item.starts_at,
        ends_at: item.ends_at,
        all_day: item.all_day,
        reminders: item.reminders,
        ticket_id: item.ticket_id,
        note: item.note,
        created_by: item.created_by.to_string(),
        source: item.source,
    }
}

const fn wire_inbox_kind(kind: InboxKind) -> WireInboxKind {
    match kind {
        InboxKind::Notify => WireInboxKind::Notify,
        InboxKind::TicketBlocked => WireInboxKind::TicketBlocked,
        InboxKind::TicketToMe => WireInboxKind::TicketToMe,
        InboxKind::Reminder => WireInboxKind::Reminder,
        InboxKind::JobFailed => WireInboxKind::JobFailed,
        InboxKind::JobDisabled => WireInboxKind::JobDisabled,
        InboxKind::JobBlocked => WireInboxKind::JobBlocked,
        InboxKind::HopRefused => WireInboxKind::HopRefused,
        InboxKind::EnvMissing => WireInboxKind::EnvMissing,
    }
}

pub(crate) fn wire_inbox_item(item: InboxItem) -> WireInboxItem {
    WireInboxItem {
        id: item.id,
        kind: wire_inbox_kind(item.kind),
        title: item.title,
        body: item.body,
        ticket_id: item.ticket_id,
        job_id: item.job_id,
        agenda_id: item.agenda_id,
        message_id: item.message_id,
        bot: item.bot,
        created_at: item.created_at,
        done_at: item.done_at,
    }
}
