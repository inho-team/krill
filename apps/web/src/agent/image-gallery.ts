type Picture = { name: string; src: string }
export type Gallery = { images: Picture[]; index: number }

// Collects only images already read in the same conversation or composer. Told apart by button even when name and address match.
export function captureGallery(root: Element | null | undefined, clicked: HTMLButtonElement): Gallery {
  const images: Picture[] = []
  let index = -1
  for (const button of root?.querySelectorAll<HTMLButtonElement>('button[data-gallery-name]') ?? []) {
    const img = button.querySelector('img')
    if (
      button.dataset.distant ||
      !img?.naturalWidth ||
      !button.getClientRects().length ||
      button.closest('[hidden],[inert]')
    )
      continue
    if (button === clicked) index = images.length
    images.push({ name: button.dataset.galleryName!, src: img.src })
  }
  if (index < 0)
    return { images: [{ name: clicked.dataset.galleryName!, src: clicked.querySelector('img')!.src }], index: 0 }
  return { images, index }
}
