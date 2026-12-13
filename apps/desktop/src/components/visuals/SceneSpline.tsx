import Spline from '@splinetool/react-spline';

export default function SceneSpline() {
  const scene = import.meta.env.VITE_VOX_SPLINE_SCENE;
  return scene ? <Spline scene={scene} renderOnDemand /> : null;
}
