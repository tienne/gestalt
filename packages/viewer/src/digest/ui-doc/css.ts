/** 화면 문서가 있는 리포트에만 싣는 스타일 */
export const UI_DOC_CSS = `
.ud{position:relative;margin:16px 0;border:1px solid var(--line);border-radius:var(--gestalt-radius-panel);background:var(--gestalt-color-background);padding:10px 14px}
.ud-kind,.ud-side>.ud-side-name{margin:0 0 6px;color:var(--muted);font-size:var(--gestalt-type-caption-size)}
.ud-runner{position:absolute;width:1px;height:1px;border:0;opacity:0;pointer-events:none}
.ud-body>*{margin-block:var(--gestalt-gap-stack)}
.ud-body>:first-child{margin-top:0}
.ud-h{margin-bottom:var(--gestalt-gap-inline)}
.ud-box{display:flex;min-width:0}.ud-box>*,.ud-grid-box>*{min-width:0;margin-block:0}
.ud-box-column{flex-direction:column}.ud-box-row{flex-wrap:wrap;align-items:center}.ud-box-row>*{flex:0 1 auto}
.ud-box-row>.ud-slider,.ud-box-row>.ud-chart,.ud-box-row>.ud-scroll{flex:1 1 240px}
.ud-box-a-start{align-items:flex-start}.ud-box-a-center{align-items:center}.ud-box-a-end{align-items:flex-end}.ud-box-a-stretch{align-items:stretch}
.ud-box-frame{border:1px solid var(--line);border-radius:var(--gestalt-radius-tab);padding:10px 12px}
.ud-box-gap0,.ud-grid-box-gap0{gap:0}.ud-box-gap1,.ud-grid-box-gap1{gap:var(--gestalt-space-1)}.ud-box-gap2,.ud-grid-box-gap2{gap:var(--gestalt-space-3)}.ud-box-gap3,.ud-grid-box-gap3{gap:var(--gestalt-space-4)}.ud-box-gap4,.ud-grid-box-gap4{gap:var(--gestalt-space-6)}
.ud-grid-box{display:grid;grid-template-columns:repeat(var(--ud-c,2),minmax(0,1fr))}
.ud-grid-box-c1{--ud-c:1}.ud-grid-box-c3{--ud-c:3}.ud-grid-box-c4{--ud-c:4}
.ud-text-muted,.ud-muted{color:var(--muted)}.ud-text-small,.ud-muted{font-size:.88em}.ud-text-large{font-size:var(--gestalt-type-title-size)}
.ud-text-strong{font-weight:var(--gestalt-weight-bold)}
.ud-text-success,.ud-stat-success .ud-stat-value{color:var(--gestalt-color-success-text)}
.ud-text-danger,.ud-stat-danger .ud-stat-value{color:var(--gestalt-color-danger-text)}
.ud-text-warning,.ud-stat-warning .ud-stat-value{color:var(--gestalt-color-warning-text)}
.ud-text-info,.ud-stat-info .ud-stat-value{color:var(--gestalt-color-info-text)}
.ud-callout{border-left:3px solid var(--muted);background:var(--chip-soft);padding:6px 12px}
.ud-callout-info{border-color:var(--gestalt-color-info-text)}.ud-callout-warning{border-color:var(--gestalt-color-warning-text)}.ud-callout-success{border-color:var(--gestalt-color-success-text)}.ud-callout-danger{border-color:var(--gestalt-color-danger-text)}
.ud-callout p,.ud-callout ul{margin:0}
.ud-check{margin-top:8px;font-size:.88em}
.ud-stat{display:flex;flex-direction:column;align-items:flex-start;gap:var(--gestalt-space-1)}
.ud-stat-label{color:var(--muted);font-size:.88em}
.ud-stat-value{font-size:1.6em;font-weight:var(--gestalt-weight-bold);line-height:1.2;font-variant-numeric:tabular-nums}
.ud-unit{font-size:.6em;margin-left:3px;color:var(--muted)}
.ud-from{font-size:var(--gestalt-type-caption-size);font-weight:var(--gestalt-weight-regular);color:var(--muted);border:1px solid var(--muted);border-radius:var(--gestalt-radius-pill);padding:0 6px;white-space:nowrap}
.ud-from-a,.ud-from-as,.ud-from-ac,.ud-from-acs{border-style:dashed;border-color:var(--gestalt-color-warning-text)}
.ud-from-s{color:var(--fg)}
.ud-v{font-variant-numeric:tabular-nums;text-decoration:underline;text-decoration-color:var(--muted);text-underline-offset:3px}
.ud-v-a,.ud-v-as,.ud-v-ac,.ud-v-acs{text-decoration-style:dashed;text-decoration-color:var(--gestalt-color-warning-text)}.ud-v-c,.ud-v-cs{text-decoration-style:dotted}
.ud-row{display:flex;justify-content:space-between;gap:var(--gestalt-gap-inline);font-variant-numeric:tabular-nums}
.ud-slider{display:block}.ud-slider input{width:100%;margin:4px 0 0;accent-color:var(--accent-fill)}
.ud-switch{display:inline-flex;gap:var(--gestalt-gap-inline);align-items:center}.ud-switch input{accent-color:var(--accent-fill)}
.ud-choice{display:flex;flex-wrap:wrap;gap:var(--gestalt-gap-inline);align-items:center}
.ud button[aria-disabled=true],.ud-still button{opacity:.6;cursor:default}
.ud-primary{border-color:var(--accent-fill)}
.ud-track{height:10px;background:var(--chip-soft);border-radius:var(--gestalt-radius-pill);overflow:hidden;margin-top:4px}
.ud-fill{display:block;height:100%;background:var(--accent-fill)}
.ud-meter-success .ud-fill{background:var(--gestalt-color-success-text)}.ud-meter-danger .ud-fill{background:var(--gestalt-color-danger-text)}.ud-meter-warning .ud-fill{background:var(--gestalt-color-warning-text)}.ud-meter-info .ud-fill{background:var(--gestalt-color-info-text)}
.ud-scroll{overflow-x:auto}.ud-table{border-collapse:collapse;font-size:.88em;width:100%}
.ud-table th,.ud-table td{padding:4px 10px;border-bottom:1px solid var(--line);text-align:left}
.ud-table .ud-num{text-align:right;font-variant-numeric:tabular-nums}.ud-table th .ud-from{margin-left:4px}
.ud-table .ud-on{background:var(--hl)}
.ud-table caption{caption-side:bottom;text-align:left;color:var(--muted);padding-top:4px}
.ud-table caption>span{position:sticky;left:0;display:inline-block;max-width:calc(100cqi - 28px)}
.ud-chart{margin:0}.ud-chart figcaption{color:var(--muted);font-size:.88em}
.ud-legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:.88em}
.ud-legend>span{display:inline-flex;gap:5px;align-items:center}
.ud-key{width:10px;height:10px;background:var(--ud-s)}
.ud-s1{--ud-s:var(--gestalt-color-series-1)}.ud-s2{--ud-s:var(--gestalt-color-series-2)}.ud-s3{--ud-s:var(--gestalt-color-series-3)}.ud-s4{--ud-s:var(--gestalt-color-series-4)}
.ud-svg{display:block;width:100%;height:auto}
.ud-grid{stroke:var(--line);stroke-width:1}.ud-hl{fill:var(--hl)}
.ud-tick,.ud-barv{fill:var(--muted);font-size:var(--gestalt-type-caption-size)}.ud-barv{fill:var(--fg)}
.ud-line{fill:none;stroke:var(--ud-s);stroke-width:2.5}.ud-dot,.ud-bar{fill:var(--ud-s)}
.ud-shape{--ud-t:var(--muted);transition:transform var(--gestalt-duration-base) var(--gestalt-ease-base),opacity var(--gestalt-duration-base) var(--gestalt-ease-base)}
.ud-tone-accent{--ud-t:var(--accent-fill)}.ud-tone-info{--ud-t:var(--gestalt-color-info-text)}.ud-tone-success{--ud-t:var(--gestalt-color-success-text)}.ud-tone-warning{--ud-t:var(--gestalt-color-warning-text)}.ud-tone-danger{--ud-t:var(--gestalt-color-danger-text)}
.ud-faded{opacity:.3}
.ud-dot-shape circle,.ud-edge polygon{fill:var(--ud-t)}
.ud-block rect{fill:var(--chip-soft);stroke:var(--ud-t);stroke-width:1.5}
.ud-edge line{stroke:var(--ud-t);stroke-width:2}.ud-dashed line{stroke-dasharray:6 5}
.ud-scene text{fill:var(--fg)}.ud-word:not(.ud-tone-neutral) text{fill:var(--ud-t)}
.ud-scene .ud-svg{font-size:var(--gestalt-type-body-size)}.ud-st-small{font-size:.92em}.ud-st-large{font-size:var(--gestalt-type-title-size);font-weight:var(--gestalt-weight-bold)}
@media (prefers-reduced-motion:reduce){.ud-shape{transition:none}}
.ud-error{display:inline-block;color:var(--gestalt-color-danger-text);border:1px dashed currentColor;padding:2px 8px;font-size:.88em}
.ud-note{color:var(--muted);font-size:.88em;margin-top:8px}
.ud-facts{font-size:.88em;margin-top:8px}
.ud-body{container-type:inline-size}
.ud-pair{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--gestalt-gap-stack);align-items:start}
.ud-pair .ud,.ud-pair .widget{margin-top:0}
@media (min-width:1680px){.ud-pair{grid-template-columns:repeat(2,minmax(0,1fr));width:min(1100px,calc(100% + (100vw - 1360px)/2 + 30px))}}
@container (max-width:460px){.ud-grid-box{grid-template-columns:minmax(0,1fr)}}
@container (max-width:560px){.ud-chart .ud-svg,.ud-scene .ud-svg{min-width:480px}}
`;
