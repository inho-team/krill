#!/usr/bin/env python3
"""Generate deterministic Rust-like fixtures for the editor spike."""

import argparse
import random
from pathlib import Path

WORDS = ['session', 'pane', 'holder', 'layout', 'frame', 'agent', 'socket', 'tail',
         'viewer', 'worktree', 'branch', 'usage', 'resize', 'attach', 'detach', 'signal']
TYPES = ['u32', 'u64', 'usize', 'String', 'bool', 'Vec<u8>', 'Option<String>', 'PathBuf']


def ident(rng):
    return '_'.join(rng.sample(WORDS, 2))


def block(rng, index):
    name = ident(rng)
    struct = ''.join(part.title() for part in name.split('_')) + str(index)
    fields = [(ident(rng), rng.choice(TYPES)) for _ in range(rng.randint(3, 6))]
    lines = [
        f'/// {struct} keeps the state for one {rng.choice(WORDS)} (생성된 픽스처 {index}).',
        '#[derive(Debug, Clone, PartialEq)]',
        f'pub struct {struct} {{',
        *[f'    pub {field}: {kind},' for field, kind in fields],
        '}',
        '',
        f'impl {struct} {{',
        f'    pub fn new() -> Self {{',
        f'        Self {{',
        *[f'            {field}: Default::default(),' for field, _ in fields],
        '        }',
        '    }',
        '',
        f'    pub fn apply_{name}(&mut self, input: &str, limit: usize) -> Result<usize, Error> {{',
        '        let mut total = 0usize;',
        '        for (index, chunk) in input.split(\',\').enumerate() {',
        '            if index >= limit {',
        f'                return Err(Error::Limit {{ index, name: "{name}".to_owned() }});',
        '            }',
        '            match chunk.trim().parse::<u64>() {',
        '                Ok(value) if value % 2 == 0 => total += value as usize,',
        '                Ok(value) => total = total.saturating_sub(value as usize),',
        f'                Err(error) => tracing::warn!(%error, "skip {name} chunk"),',
        '            }',
        '        }',
        f'        // Keep the counter bounded so a noisy {rng.choice(WORDS)} cannot grow memory.',
        f'        Ok(total.min({rng.randint(1, 9) * 1024}))',
        '    }',
        '}',
        '',
    ]
    return lines


def generate(lines, seed):
    rng = random.Random(seed)
    out = ['//! Generated fixture for the krill editor spike. Not real code.', '',
           'use std::path::PathBuf;', '']
    index = 0
    while len(out) < lines:
        out.extend(block(rng, index))
        index += 1
    return '\n'.join(out[:lines]) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lines', type=int, default=10_000)
    parser.add_argument('--seed', type=int, default=7)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(generate(args.lines, args.seed))


if __name__ == '__main__':
    main()
