export const publicationPlatforms = [
  {key:'makerworld', label:'MakerWorld', short:'MW', placeholder:'https://makerworld.com/de/models/…'},
  {key:'printables', label:'Printables', short:'P', placeholder:'https://www.printables.com/model/…'},
  {key:'thingiverse', label:'Thingiverse', short:'T', placeholder:'https://www.thingiverse.com/thing:…'},
  {key:'cults3d', label:'Cults3D', short:'C', placeholder:'https://cults3d.com/en/3d-model/…'},
] as const;

export type PublicationPlatform = typeof publicationPlatforms[number]['key'];
export type PublicationUrls = Partial<Record<PublicationPlatform,string>>;

// All four monograms use a matching angular, heavyweight custom vector alphabet.
// They are paths, not font glyphs, so the appearance does not depend on installed fonts.
// SVG artwork is original to 3db, with no external brand artwork or font files.
const glyphs: Record<PublicationPlatform,{viewBox:string;path:string}> = {
  makerworld:{
    viewBox:'0 0 56 26',
    path:'M1 25V1H9L14 8L19 1H27V25H20V12L14 18L8 12V25Z M29 1H36V16L42 9L48 16V1H55V22L51 25H47L42 19L37 25H33L29 21Z',
  },
  printables:{
    viewBox:'0 0 26 26',
    path:'M1 25V1H19L25 7V14L19 20H9V25Z M9 8V13H17V8Z',
  },
  thingiverse:{
    viewBox:'0 0 26 26',
    path:'M1 1H25V8H17V25H9V8H1Z',
  },
  cults3d:{
    viewBox:'0 0 26 26',
    path:'M25 1H7L1 7V19L7 25H25V18H10L9 17V9L10 8H25Z',
  },
};

function PlatformMonogram({platform}:{platform:PublicationPlatform}) {
  const glyph=glyphs[platform];
  return <svg className="publication-glyph" viewBox={glyph.viewBox} aria-hidden="true" focusable="false">
    <path d={glyph.path} fill="currentColor" fillRule="evenodd"/>
  </svg>;
}

export default function PublicationMarks({urls}:{urls:PublicationUrls}) {
  const active = publicationPlatforms.filter(p => !!urls[p.key]?.trim());
  if (!active.length) return null;
  return <span className="publication-indicators" aria-label="Veröffentlichungsplattformen">
    {active.map(p => <span className="publication-indicator" key={p.key} title={`Auf ${p.label} veröffentlicht`} aria-label={`Auf ${p.label} veröffentlicht`}>
      <PlatformMonogram platform={p.key}/>
    </span>)}
  </span>;
}
