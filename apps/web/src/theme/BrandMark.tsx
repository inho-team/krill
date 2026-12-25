/** 로고(public/pitter-mark.svg와 같은 모양). 크림색 부분은 밝은 바탕에서 보이지 않아 로고의 남색으로 바꾼다. */
export function BrandMark({ height }: { height: number }) {
  return (
    <svg
      viewBox="0 0 384 512"
      height={height}
      width={height * 0.75}
      role="img"
      aria-label="Pitter"
      className="brand-mark"
      style={{ flex: 'none', display: 'block' }}
    >
      <path
        className="brand-mark-fold"
        d="M 108 195.5 A 84 86.5 0 0 0 201.42 281.45 A 146.9 146.9 0 0 0 358.29 98.03 A 192 196 0 0 1 108 372.25 Z"
      />
      <path
        fill="#F07454"
        d="M 0 507 L 0 196 A 192 196 0 0 1 358.29 98.03 A 146.9 146.9 0 0 1 201.42 281.45 A 84 86.5 0 1 0 108 195.5 L 108 416 C 108 470 76.5 512 14.5 512 L 5 512 Q 0 512 0 507 Z"
      />
    </svg>
  )
}
