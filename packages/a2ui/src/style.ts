/** The look of a surface. A page changes it with the custom properties, or with `::part(Button)` and the like. */
export const STYLE = `:host{display:block;font:var(--wcs-a2ui-font,inherit);color:var(--wcs-a2ui-color,inherit)}
[hidden]{display:none!important}
.row,.column{display:flex;gap:var(--wcs-a2ui-gap,8px)}.column{flex-direction:column}.list{overflow:auto}
.a-start{align-items:flex-start}.a-center{align-items:center}.a-end{align-items:flex-end}
.j-center{justify-content:center}.j-end{justify-content:flex-end}.j-spaceBetween{justify-content:space-between}.j-spaceAround{justify-content:space-around}.j-spaceEvenly{justify-content:space-evenly}
.row.j-stretch>*{flex:1}
article{border:1px solid var(--wcs-a2ui-border,#ccc);border-radius:var(--wcs-a2ui-radius,8px);padding:16px}
.text>*{margin:0}.text>*+*{margin-top:.5em}ul,ol{padding-left:1.4em}
img,video{max-width:100%}audio{width:100%}figure{margin:0}img.icon{width:24px;height:24px}img.avatar{width:40px;height:40px;border-radius:50%}img.smallFeature{max-width:100px}img.header{width:100%}
.fit-contain{object-fit:contain}.fit-cover{object-fit:cover}.fit-none{object-fit:none}.fit-scaleDown{object-fit:scale-down}
span.icon{font-family:"Material Symbols Outlined";font-size:24px;line-height:1;display:inline-block;font-feature-settings:"liga"}
hr{width:100%;border:0;border-top:1px solid var(--wcs-a2ui-border,#ccc);margin:0}hr.vertical{width:0;height:auto;border-top:0;border-left:1px solid var(--wcs-a2ui-border,#ccc);align-self:stretch}
.field{display:flex;flex-direction:column;gap:4px}.option{display:flex;gap:6px;align-items:center}fieldset{border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:4px}fieldset.chips{flex-flow:row wrap}
input,textarea,button{font:inherit}.wrong{color:var(--wcs-a2ui-error,#b00020);white-space:pre-line}.wrong:empty{display:none}
button.primary{background:var(--wcs-a2ui-primary,#1a56db);color:var(--wcs-a2ui-on-primary,#fff);border:0;border-radius:var(--wcs-a2ui-radius,8px);padding:6px 12px}button.borderless{background:none;border:0}button:disabled{opacity:.5}
[role=tablist]{display:flex;gap:4px}[role=tab][aria-selected=true]{font-weight:bold}dialog form{text-align:right}`;
