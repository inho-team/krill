import type { ProjectIcon } from '@pitter/protocol'
import {
  Folder,
  Code2,
  SquareTerminal,
  Bot,
  Package,
  Database,
  Globe,
  Server,
  Cpu,
  Layers,
  Braces,
  Rocket,
  Wrench,
  Briefcase,
  Building2,
  Palette,
  Gauge,
  Sparkles,
  Shapes,
  Box,
  House,
} from 'lucide-react'
const symbols = {
  Folder,
  Code2,
  SquareTerminal,
  Bot,
  Package,
  Database,
  Globe,
  Server,
  Cpu,
  Layers,
  Braces,
  Rocket,
  Wrench,
  Briefcase,
  Building2,
  Palette,
  Gauge,
  Sparkles,
  Shapes,
  Box,
  House,
}
export function ProjectMark({
  icon,
  name,
  color,
  size,
}: {
  icon: ProjectIcon | null | undefined
  name: string
  color: string | undefined
  size: number
}) {
  const SymbolIcon = icon?.type === 'lucide' ? symbols[icon.name] : undefined
  const text =
    icon?.type === 'emoji'
      ? icon.emoji
      : icon?.type === 'letters'
        ? icon.text
        : Array.from(name)
            .slice(0, size === 17 ? 2 : 1)
            .join('')
            .toUpperCase()
  return (
    <span
      aria-hidden="true"
      data-project-mark={icon?.type ?? 'default'}
      style={{
        display: 'inline-flex',
        flex: 'none',
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: Math.round(size * 0.26),
        fontSize: size * (icon?.type === 'emoji' ? 0.75 : Array.from(text).length > 1 ? 0.45 : 0.62),
        lineHeight: 1,
        fontWeight: 650,
        overflow: 'hidden',
        background: color
          ? color + '33'
          : ['var(--tagpurple)', 'var(--taggreen)', 'var(--tagblue)', 'var(--tagamber)'][name.length % 4],
        color: color ? 'color-mix(in srgb, ' + color + ' 45%, var(--text))' : undefined,
      }}
    >
      {icon?.type === 'image' ? (
        <img alt="" width={size} height={size} src={icon.src} style={{ objectFit: 'contain' }} />
      ) : SymbolIcon ? (
        <SymbolIcon size={Math.round(size * 0.76)} />
      ) : (
        text
      )}
    </span>
  )
}
