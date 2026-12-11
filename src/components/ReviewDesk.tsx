import { MarkedQuote } from './MarkedQuote';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { buildFlowSyncDemoReport, buildNexusGridDemoReport } from '../data/demos';
import type { AssetSlide } from '../types/audit';
import { getDemoSlideImages } from '../utils/demoCanvasRenderer';

type SampleId = 'demo-nexusgrid-v1' | 'demo-flowsync-v1';
type SampleView = 'original' | 'edit' | 'slide';

const samples = {
  'demo-nexusgrid-v1': {
    name: 'NexusGrid', kind: 'Pitch deck',
    notes: [
      { phrase: 'Global Enterprise Workflows', question: 'Which workflow?', note: 'Name the buyer and the job they need done.', change: 'Invoice exceptions give the reader a specific job. Mid-market supply chains identify the buyer.' },
      { phrase: 'zero friction', question: 'What changed?', note: 'Replace the promise with one result the company can substantiate.', change: 'Revenue, customer count and cost reduction replace “zero friction.” Verify those figures before publishing.' },
    ],
  },
  'demo-flowsync-v1': {
    name: 'FlowSync', kind: 'Landing page',
    notes: [
      { phrase: 'Workflow Synergy', question: 'What does it do?', note: 'Name the systems the buyer can connect.', change: 'The reader can now identify the systems being connected. Verify the 15-minute setup claim.' },
      { phrase: 'next-generation autonomous intelligence', question: 'What gets easier?', note: 'Describe the manual work that disappears.', change: 'CSV exports and lead routing give the buyer concrete work to recognize. Check the time savings against a real baseline.' },
    ],
  },
} as const;

function PageStepper({ position, count, label, onChange }: {
  position: number; count: number; label: string; onChange: (index: number) => void;
}) {
  return <div className="desk-stepper">
    <button type="button" data-sound="select" aria-label={'Previous ' + label} disabled={position === 0}
      onClick={() => onChange(position - 1)}><ChevronLeft size={17}/></button>
    <span aria-live="polite">{label} {position + 1} / {count}</span>
    <button type="button" data-sound="select" aria-label={'Next ' + label} disabled={position + 1 >= count}
      onClick={() => onChange(position + 1)}><ChevronRight size={17}/></button>
  </div>;
}

interface Props {
  slides: AssetSlide[];
  title: string;
  onOpenSample: (id: SampleId, pinId: string) => void;
}
export function ReviewDesk({ slides, title, onOpenSample }: Props) {
  const [id, setId] = useState<SampleId>('demo-nexusgrid-v1');
  const [sampleView, setSampleView] = useState<SampleView>('original');
  const [finding, setFinding] = useState(0);
  const [uploadIndex, setUploadIndex] = useState(0);
  const [browseSample, setBrowseSample] = useState(false);
  const sample = samples[id];
  const report = useMemo(() => id === 'demo-nexusgrid-v1'
    ? buildNexusGridDemoReport({ skipImages: true })
    : buildFlowSyncDemoReport({ skipImages: true }), [id]);
  const pin = report.pins[finding];
  const note = sample.notes[finding];
  const uploaded = slides.length > 0 && !browseSample;
  useEffect(() => {
    setBrowseSample(false);
    setUploadIndex(0);
  }, [slides]);
  const cover = useMemo(() => sampleView === 'slide' && !uploaded ? getDemoSlideImages(id)[0] : null, [sampleView, uploaded, id]);
  const current = Math.min(uploadIndex, Math.max(0, slides.length - 1));
  const slide = slides[current];

  return <section className="desk-reader" aria-label={uploaded ? 'Source preview' : 'Sample review'}>
    <header className="desk-reader-head">
      <h2>{uploaded ? 'Source preview' : 'Sample review'}</h2>
      {uploaded ? <button type="button" className="desk-quiet" onClick={() => setBrowseSample(true)}>View sample</button> :
        <label className="desk-sample-choice"><span className="sr-only">Sample report</span>
          <select value={id} onChange={event => {
            setId(event.target.value as SampleId); setFinding(0); setSampleView('original');
          }}>
            <option value="demo-nexusgrid-v1">NexusGrid · pitch deck</option>
            <option value="demo-flowsync-v1">FlowSync · landing page</option>
          </select>
        </label>}
    </header>

    {uploaded && slide ? <>
      <div className="desk-stage desk-upload-stage">
        {slide.imageDataUrl
          ? <img className="desk-upload-image" src={slide.imageDataUrl} alt={slide.label || 'Uploaded slide ' + (current + 1)} />
          : <article className="desk-upload-text"><h3>{slide.label}</h3><p>{slide.extractedText}</p></article>}
      </div>
      <footer className="desk-reader-foot"><span className="desk-file-title">{title || slide.label}</span>
        <PageStepper position={current} count={slides.length} label="Page" onChange={setUploadIndex}/></footer>
    </> : <>
      <div className="desk-stage">
        <div className="desk-mode" role="group" aria-label="Sample view">
          {([['original','Original'],['edit','Suggested edit'],['slide','Source image']] as const).map(([value,label]) =>
            <button type="button" key={value} data-sound="select" aria-pressed={sampleView === value}
              onClick={() => setSampleView(value)}>{label}</button>)}
        </div>
        {sampleView === 'slide'
          ? <div className="desk-original-image">{cover ? <img src={cover} alt={sample.name + ' original ' + sample.kind.toLowerCase()} /> : <p className="desk-image-fallback">Image preview unavailable. The original wording is available in the Original tab.</p>}</div>
          : <article className={'desk-proof-sheet ' + (sampleView === 'edit' ? 'desk-proof-edit' : '')} key={id + finding + sampleView}>
            <div className="desk-proof-meta"><strong>{sample.name}</strong><span>{sample.kind} / {id === 'demo-nexusgrid-v1' ? 'Slide 1' : 'Hero'}</span></div>
            <blockquote>{sampleView === 'original'
              ? <MarkedQuote text={pin.quotedWeakText} phrase={note.phrase} />
              : pin.surgicalFix.replace(/^["“]|["”]$/g, '')}</blockquote>
            <div className="desk-margin-note">
              <span className="desk-proof-num" aria-hidden="true">{String(finding + 1).padStart(2,'0')}</span>
              <div><h3>{sampleView === 'edit' ? 'What changed?' : note.question}</h3>
                <p>{sampleView === 'edit' ? note.change : note.note}</p></div>
            </div>
          </article>}
      </div>
      <footer className="desk-reader-foot">
        <PageStepper position={finding} count={sample.notes.length} label="Excerpt" onChange={setFinding}/>
        <button type="button" className="desk-open-report" onClick={() => onOpenSample(id, pin.id)}>Open sample report <ArrowUpRight size={16}/></button>
      </footer>
      {slides.length > 0 && <button type="button" className="desk-back" onClick={() => setBrowseSample(false)}>Back to my source <ArrowRight size={15}/></button>}
    </>}
  </section>;
}
