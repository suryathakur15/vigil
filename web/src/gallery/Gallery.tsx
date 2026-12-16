import { Page, PageHeader } from '../ui/surfaces';
import { Buttons, ChipsAndBadges, Inputs, Overlays } from './ControlSections';
import { Content, Identity, States, Surfaces, Tokens } from './DataSections';
import s from './gallery.module.css';

const SECTIONS = [
  ['buttons', 'Buttons'],
  ['chips', 'Chips and badges'],
  ['inputs', 'Inputs'],
  ['overlays', 'Overlays'],
  ['identity', 'Source identity'],
  ['surfaces', 'Cards and meters'],
  ['states', 'States'],
  ['content', 'Code and Markdown'],
  ['tokens', 'Tokens'],
] as const;

/** Live component gallery: the reviewable design artefact for the shared UI kit. */
export default function Gallery() {
  return (
    <Page>
      <PageHeader title="Gallery" subtitle="Every shared component, live, in the current theme, accent and density." />
      <nav className={s.toc} aria-label="Gallery sections">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className={s.tocLink}>
            {label}
          </a>
        ))}
      </nav>
      <Buttons />
      <ChipsAndBadges />
      <Inputs />
      <Overlays />
      <Identity />
      <Surfaces />
      <States />
      <Content />
      <Tokens />
    </Page>
  );
}
