# Voice Workspace visuals

Use the **Voice visualization** menu to change the microphone status illustration. Your selection stays on this device. Narrow layouts use the main waveform, and reduced-motion mode uses a static icon.

- **3D ledger** uses Three.js, React Three Fiber, and a Theatre.js pose.
- **Signal glow** uses OGL with a custom WebGL shader.
- **Level bars**, **Signal rings**, and **Orbit** use PixiJS, p5.js, and Babylon.js respectively.
- **Interactive ledger** uses the existing Three.js scene.

GSAP, Lenis, Motion, Lottie, Anime.js, and the shadcn-style controls remain part of the application. The sign-in styling adapts the ideas from [React Bits Blur Text](https://www.reactbits.dev/text-animations/blur-text), [Aceternity Spotlight](https://ui.aceternity.com/components/spotlight), and [Magic UI Shine Border](https://magicui.design/docs/components/shine-border).

To enable Spline or Rive, place your exported scene or artboard in `apps/desktop/public` and add its URL to `apps/desktop/.env.local` before restarting or building the frontend:

```dotenv
VITE_VOX_SPLINE_SCENE=./voice-scene.splinecode
VITE_VOX_RIVE_ARTBOARD=./voice-indicator.riv
```

Each configured option appears in the same menu. Use approved assets from your own Spline and Rive projects.
