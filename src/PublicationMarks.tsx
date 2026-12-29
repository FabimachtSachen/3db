import type {ReactNode} from 'react';

export const publicationPlatforms = [
  {key:'makerworld', label:'MakerWorld', short:'MW', placeholder:'https://makerworld.com/de/models/…'},
  {key:'printables', label:'Printables', short:'P', placeholder:'https://www.printables.com/model/…'},
  {key:'thingiverse', label:'Thingiverse', short:'T', placeholder:'https://www.thingiverse.com/thing:…'},
  {key:'cults3d', label:'Cults3D', short:'C', placeholder:'https://cults3d.com/en/3d-model/…'},
] as const;

export type PublicationPlatform = typeof publicationPlatforms[number]['key'];
export type PublicationUrls = Partial<Record<PublicationPlatform,string>>;

function MakerWorldMonogram(): ReactNode {
  // Angular, two-letter monogram, closely matching the 3db branding.
  // Local original SVG: no external image, font download, or trademark graphic.
  return <svg viewBox="0 0 56 26" width="22" height="13" aria-hidden="true" focusable="false">
    <path d="M1 25V1H9L14 8L19 1H27V25H20V12L14 18L8 12V25Z" fill="currentColor"/>
    <path d="M29 1H36V16L42 9L48 16V1H55V22L51 25H47L42 19L37 25H33L29 21Z" fill="currentColor"/>
  </svg>;
}

export default function PublicationMarks({urls}:{urls:PublicationUrls}) {
  const active = publicationPlatforms.filter(p => !!urls[p.key]?.trim());
  if (!active.length) return null;
  return <span className="publication-indicators" aria-label="Veröffentlichungsplattformen">
    {active.map(p => <span className="publication-indicator" key={p.key} title={`Auf ${p.label} veröffentlicht`} aria-label={`Auf ${p.label} veröffentlicht`}>
      {p.key === 'makerworld' ? <MakerWorldMonogram/> : p.short}
    </span>)}
  </span>;
}
