# Motion design review

| Requested effect | Application decision |
| --- | --- |
| Skeleton loading | Existing metric, list and table skeletons retained. |
| Shared elements | Existing sidebar active-selection pill retained. |
| Scroll reveals | Added subtle intersection-based reveals to choreography items. |
| Morphing icons | Omitted: stable action icons are clearer for financial operations. |
| Animated accordions | Existing server-endpoint disclosure retained; added expanded state and panel association. |
| Stacked toasts | Added up to three dismissible success notifications with expiry. Errors remain inline. |
| Hover lift | Added a small pointer-only lift for enabled workspace/login buttons. |
| Typing indicator | Omitted: this is not a chat interface; recording and processing states already communicate activity. |
| Scroll snapping | Omitted: free scrolling is appropriate for tables and forms. |
| Directional slides | Added subtle horizontal toast entry; existing view entry transitions retained. |
| Layout animations | Existing sidebar/invoice motion retained; toast stacking animates layout changes. |
| Error shake | Added brief restrained shake to announced login/application errors. |
| Drawn checkmarks | Added SVG checkmark drawing to success notifications. |
| Streaming text | Existing browser speech interim transcript retained; no artificial streaming of finalized financial data. |
| 3D tilt | Omitted: distracting for data entry and invoice review. |
| Scroll progress | Added workspace scroll position indicator, hidden by zero scale for short pages. |
| Ease-out curves | Existing GSAP ease-out retained; new transitions use ease-out. |
| Reduced motion | Unified shell/login with the root MotionConfig; new effects honor reduced motion. Existing CSS and GSAP guards retained. |

Validation: desktop TypeScript check. New animations have not received a fresh visual browser walkthrough in this change.
