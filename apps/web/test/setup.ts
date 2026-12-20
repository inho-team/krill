import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

// jsdom 기본 폭(1024)은 서랍 배치라, 시험의 기본을 데스크톱 시안 폭으로 둔다.
window.innerWidth = 1440
