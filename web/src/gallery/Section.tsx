import type { ReactNode } from 'react';
import s from './gallery.module.css';

type SectionProps = { id: string; title: string; note?: string; children: ReactNode };

/** One gallery section: a heading, an optional usage note and a stage. */
export function Section({ id, title, note, children }: SectionProps) {
  return (
    <section id={id} className={s.section} aria-labelledby={`${id}-h`}>
      <header className={s.sectionHead}>
        <h2 id={`${id}-h`} className={s.sectionTitle}>
          {title}
        </h2>
        {note && <p className={s.sectionNote}>{note}</p>}
      </header>
      <div className={s.stage}>{children}</div>
    </section>
  );
}

/** A labelled group of examples laid out in a row. */
export function Specimen({ label, children, column }: { label: string; children: ReactNode; column?: boolean }) {
  return (
    <div className={s.specimen}>
      <span className={s.specimenLabel}>{label}</span>
      <div className={column ? s.column : s.rowWrap}>{children}</div>
    </div>
  );
}
