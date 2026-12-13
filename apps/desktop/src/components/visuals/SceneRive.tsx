import { useRive } from '@rive-app/react-canvas';

export default function SceneRive() {
  const { RiveComponent } = useRive({ src: import.meta.env.VITE_VOX_RIVE_ARTBOARD, autoplay: true });
  return <RiveComponent />;
}
