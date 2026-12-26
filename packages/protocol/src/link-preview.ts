import * as z from 'zod'

// Allows only the same range as Orca's chat. The host's linkPreview.get checks DNS and redirects.
const localNames = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']
export function previewUrl(href: string): string | null {
  if (href.length > 8192) return null
  try {
    const url = new URL(href)
    const host = url.hostname.toLowerCase().replace(/\.$/, '')
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      !host.includes('.') ||
      /^[\d.]+$/.test(host) ||
      host.startsWith('[') ||
      localNames.some((s) => host.endsWith(s))
    )
      return null
    url.hash = ''
    return url.href
  } catch {
    return null
  }
}
export const PreviewRequest = z.strictObject({ url: z.string().transform(previewUrl).pipe(z.string()) })
const picture = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/^data:image\/(?:png|jpeg|gif|webp|avif|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/]+=*$/i)
    .nullable()
    .catch(null)
export const PagePreview = z.object({
  url: z.string().transform(previewUrl).pipe(z.string()),
  title: z.string().max(4096).nullable(),
  description: z.string().max(8192).nullable(),
  siteName: z.string().max(1024).nullable(),
  imageDataUrl: picture(1400000),
  faviconDataUrl: picture(88000),
})
export type PagePreview = z.infer<typeof PagePreview>
