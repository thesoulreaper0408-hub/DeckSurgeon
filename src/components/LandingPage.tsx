import { useMemo } from 'react';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { buildFlowSyncDemoReport } from '../data/demos';
import { MarkedQuote } from './MarkedQuote';

interface LandingPageProps {
  onStart: () => void;
  onOpenSample: (id: 'demo-flowsync-v1', pinId: string) => void;
}

export function LandingPage({ onStart, onOpenSample }: LandingPageProps) {
  const sample = useMemo(() => buildFlowSyncDemoReport({ skipImages: true }), []);
  const finding = sample.pins[0];

  return (
    <main className="front-page">
      <section className="front-intro" aria-labelledby="product-purpose">
        <h1 id="product-purpose">An editor for pitch decks and sales copy.</h1>
        <p>Upload a PDF or screenshots, or paste your draft. DeckSurgeon flags unclear wording, suggests rewrites, and shows which claims need evidence.</p>
        <div className="front-actions">
          <button type="button" className="front-primary" onClick={onStart}>Start a review <ArrowRight size={17} aria-hidden="true"/></button>
          <button type="button" className="front-secondary" onClick={() => onOpenSample('demo-flowsync-v1', finding.id)}>Explore a sample <ArrowUpRight size={16} aria-hidden="true"/></button>
        </div>
      </section>

      <figure className="front-example" aria-labelledby="example-caption">
        <figcaption id="example-caption"><strong>Inside a review</strong><span>FlowSync · sample landing page</span></figcaption>
        <div className="front-sheet">
          <div className="front-original">
            <h2>Original headline</h2>
            <blockquote><MarkedQuote text={finding.quotedWeakText} phrase="Workflow Synergy"/></blockquote>
            <p className="front-note">Which tools does it connect?</p>
          </div>
          <div className="front-edit">
            <h2>Suggested rewrite</h2>
            <blockquote>{finding.surgicalFix.replace(/^["“]|["”]$/g, '')}</blockquote>
          </div>
        </div>
      </figure>
    </main>
  );
}
