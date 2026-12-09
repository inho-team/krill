//! Conversions between core bot types and their wire forms.

use krill_core::bots::registry::{Bot, BotAgent, BotRole};
use krill_protocol::bots::{WireBot, WireBotAgent, WireBotRole};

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
