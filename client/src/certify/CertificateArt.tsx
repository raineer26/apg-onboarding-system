import { useEffect, useState } from 'react';
import type { CertificateLayout, CertificateTemplateInfo } from '@apg/shared';

export const fontFamily = (templateKey: string, fontKey: string) => `cert-${templateKey}-${fontKey}`;

/** Font families already added to the page (the editor and the design gallery share them). */
const loadedFamilies = new Map<string, Promise<void>>();

/** Loads the template's font files into the page so the drawing uses the same fonts as the PDF. */
export function useTemplateFonts(template: CertificateTemplateInfo): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const loads = template.fonts.map((font) => {
      const family = fontFamily(template.key, font.key);
      let load = loadedFamilies.get(family);
      if (!load) {
        load = new FontFace(family, `url(${template.fontUrls[font.key]})`).load().then((face) => {
          document.fonts.add(face);
        });
        loadedFamilies.set(family, load);
      }
      return load;
    });
    Promise.allSettled(loads).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [template]);
  return ready;
}

interface Props {
  template: CertificateTemplateInfo;
  layout: CertificateLayout | null;
  /** Read out for screen readers, e.g. "Certificate of Completion for Ana Reyes". */
  label: string;
  /** In the editor: which text box is being edited, and picking one by clicking the certificate. */
  selected?: string | null;
  onSelectField?: (key: string) => void;
  /** In the editor: the signature picture to draw for a signatory, when it prints one. */
  signatureUrl?: (key: string) => string | null;
}

/** A certificate drawn as it prints: the artwork, then each laid-out line of text, rules and signature pictures. */
export function CertificateArt({ template, layout, label, selected = null, onSelectField, signatureUrl }: Props) {
  const fontsReady = useTemplateFonts(template);
  if (!fontsReady || !layout) return <div className="cert-loading">Preparing the certificate…</div>;
  const interactive = Boolean(onSelectField);
  return (
    <svg viewBox={`0 0 ${template.width} ${template.height}`} role="img" aria-label={label} className={interactive ? undefined : 'cert-static'}>
      <image href={template.backgroundUrl} x={0} y={0} width={template.width} height={template.height} preserveAspectRatio="none" />
      {signatureUrl
        ? layout.images.map((box) => {
            const url = signatureUrl(box.key);
            return url ? (
              <image key={`sig-${box.key}`} href={url} x={box.x} y={box.y} width={box.width} height={box.height} preserveAspectRatio="xMidYMax meet" />
            ) : null;
          })
        : null}
      {layout.rules.map((rule, index) => (
        <line key={index} x1={rule.x1} x2={rule.x2} y1={rule.y} y2={rule.y} stroke={rule.color} strokeWidth={rule.width} />
      ))}
      {layout.fields.map((field) => (
        <g
          key={field.key}
          className={interactive ? `cert-field${selected === field.key ? ' is-selected' : ''}${field.overflow ? ' is-overflow' : ''}` : undefined}
          onMouseDown={
            interactive
              ? (event) => {
                  event.preventDefault();
                  onSelectField!(field.key);
                }
              : undefined
          }
        >
          {interactive ? <rect x={field.box.x - 4} y={field.box.y - 2} width={field.box.width + 8} height={field.box.height + 4} rx={2} /> : null}
          {field.lines.map((line, lineIndex) =>
            line.segments.map((segment, segmentIndex) =>
              segment.text ? (
                <text
                  key={`${lineIndex}-${segmentIndex}`}
                  x={segment.x}
                  y={line.y}
                  fontFamily={fontFamily(template.key, segment.bold && field.boldFont ? field.boldFont : field.font)}
                  fontSize={field.size}
                  fill={field.color}
                  stroke={segment.bold && !field.boldFont ? field.color : undefined}
                  strokeWidth={segment.bold && !field.boldFont ? field.boldStroke : undefined}
                  letterSpacing={field.letterSpacing || undefined}
                  textLength={segment.width > 0 ? segment.width : undefined}
                  lengthAdjust="spacing"
                  style={{ whiteSpace: 'pre', fontKerning: 'none', fontVariantLigatures: 'none' }}
                >
                  {segment.text}
                </text>
              ) : null,
            ),
          )}
        </g>
      ))}
    </svg>
  );
}
