export function exportSvgElement(svgElement: SVGSVGElement, filename: string) {
  const clone = svgElement.cloneNode(true) as SVGSVGElement

  // Inline computed styles
  const allElements = clone.querySelectorAll('*')
  const originalElements = svgElement.querySelectorAll('*')

  allElements.forEach((el, i) => {
    const orig = originalElements[i]
    if (orig && el instanceof SVGElement) {
      const computed = getComputedStyle(orig)
      const importantStyles = ['fill', 'stroke', 'stroke-width', 'font-family', 'font-size', 'font-weight', 'opacity']
      importantStyles.forEach(prop => {
        const val = computed.getPropertyValue(prop)
        if (val) {
          (el as SVGElement).style.setProperty(prop, val)
        }
      })
    }
  })

  const serializer = new XMLSerializer()
  const svgString = serializer.serializeToString(clone)
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.download = `${filename}.svg`
  link.href = url
  link.click()

  URL.revokeObjectURL(url)
}
