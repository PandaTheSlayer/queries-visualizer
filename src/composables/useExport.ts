import { toSvg, toPng } from 'html-to-image'

export type ExportFormat = 'png' | 'svg'

export function useExport() {
  async function exportElement(element: HTMLElement, filename: string, format: ExportFormat) {
    try {
      let dataUrl: string

      if (format === 'svg') {
        dataUrl = await toSvg(element, {
          backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--editor-bg').trim() || '#ffffff',
          quality: 1,
        })
      } else {
        dataUrl = await toPng(element, {
          backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--editor-bg').trim() || '#ffffff',
          pixelRatio: 2,
          quality: 1,
        })
      }

      const link = document.createElement('a')
      link.download = `${filename}.${format}`
      link.href = dataUrl
      link.click()
    } catch (err) {
      console.error('Export failed:', err)
      throw err
    }
  }

  return { exportElement }
}
