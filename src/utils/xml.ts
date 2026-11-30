import type { Attr, Document, Element } from '@xmldom/xmldom';

export const DEFAULT_SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

export const ELEMENT_NODE = 1;

export function elementsWithAttribute(document: Document, name: string): Element[] {
  return Array.from(document.getElementsByTagName('*')).filter((element) =>
    element.hasAttributeNS(null, name)
  );
}

export function attributesByName(
  document: Document,
  name: string,
  namespace: string | null = null
): Attr[] {
  const attributes: Attr[] = [];
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    const attribute = element.getAttributeNodeNS(namespace, name);
    if (attribute) attributes.push(attribute);
  }
  return attributes;
}

/** Internal namespace map that xmldom keeps on every element. */
export function getNamespaceMap(element: Element): Record<string, string> {
  return (element as unknown as { _nsMap?: Record<string, string> })._nsMap ?? {};
}

/** Rename an element in place (xmldom keeps the name in three writable properties). */
export function renameElement(element: Element, name: string): void {
  const writable = element as unknown as { nodeName: string; tagName: string; localName: string };
  writable.nodeName = name;
  writable.tagName = name;
  writable.localName = name;
}
