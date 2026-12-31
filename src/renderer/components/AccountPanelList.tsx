import { useRef } from "react";

import type { CSSProperties, ReactNode } from "react";

export interface SectionView {
  expanded: boolean;
  sort: "name" | "popular";
}

export function PanelIcon({ name }: { name: string }) {
  return (
    <span aria-hidden="true" className="material-symbols-outlined">
      {name}
    </span>
  );
}

interface Disclosure {
  title: string;
  expanded: boolean;
  onToggle: () => void;
}

function Toggle({
  title,
  expanded,
  onToggle,
  children,
}: Disclosure & { children?: ReactNode }) {
  return (
    <button
      className={children ? "fp-group-toggle" : "fp-fold"}
      aria-label={title + (expanded ? " 접기" : " 펼치기")}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      <PanelIcon name={expanded ? "expand_more" : "chevron_right"} />
      {children}
    </button>
  );
}

interface SectionProps {
  title: string;
  count: number;
  controls?: ReactNode;
  view: SectionView;
  onChange: (view: SectionView) => void;
  content: ReactNode;
}

function Section({
  title,
  count,
  controls,
  view,
  onChange,
  content,
  index,
}: SectionProps & { index: number }) {
  const { expanded, sort } = view;
  const body = useRef<HTMLDivElement>(null);
  function jump() {
    if (!expanded) onChange({ ...view, expanded: true });
    requestAnimationFrame(() =>
      body.current?.scrollIntoView({ block: "start" }),
    );
  }
  return (
    <>
      <h2 style={{ top: `calc(${index} * var(--heading))` }}>
        <Toggle
          title={title}
          expanded={expanded}
          onToggle={() => onChange({ ...view, expanded: !expanded })}
        />
        <button className="fp-jump" title={title + " 처음으로"} onClick={jump}>
          {title}
          <span className="fp-count">{count}</span>
        </button>
        {controls}
        <select
          aria-label={title + " 정렬"}
          value={sort}
          onChange={(e) =>
            onChange({
              ...view,
              sort: e.target.value === "name" ? "name" : "popular",
            })
          }
        >
          <option value="popular">인기순</option>
          <option value="name">이름순</option>
        </select>
      </h2>
      <div
        className="fp-rows"
        ref={body}
        hidden={!expanded}
        role="region"
        aria-label={title}
        style={
          {
            "--sticky-height": `calc(${index + 1} * var(--heading))`,
          } as CSSProperties
        }
      >
        {content}
      </div>
    </>
  );
}

export function PanelSections({
  sections,
}: {
  sections: (SectionProps | false)[];
}) {
  return sections
    .filter((section) => section !== false)
    .map((section, index) => (
      <Section key={section.title} {...section} index={index} />
    ));
}

export function PanelGroup<T>({
  title,
  expanded,
  onToggle,
  count,
  summary,
  actions,
  items,
  renderItem,
}: Disclosure & {
  count?: number;
  summary?: ReactNode;
  actions?: ReactNode;
  items: T[];
  renderItem: (item: T) => ReactNode;
}) {
  return (
    <div className="fp-group">
      <div className="fp-group-row">
        <h3>
          <Toggle title={title} expanded={expanded} onToggle={onToggle}>
            <span className="fp-group-label">
              <strong title={title}>{title}</strong>
              {summary && <small>{summary}</small>}
            </span>
            {count != null && <span className="fp-count">{count}</span>}
          </Toggle>
        </h3>
        {actions && <div className="fp-actions">{actions}</div>}
      </div>
      {expanded && <ul aria-label={title}>{items.map(renderItem)}</ul>}
    </div>
  );
}
