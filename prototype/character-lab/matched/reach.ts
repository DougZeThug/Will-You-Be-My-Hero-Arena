// Step E of the matched-view proof (cut the profile into derived overlap layers and test
// one reach) is gated on the neutral turn passing and has NOT been attempted; see
// matched/README.md. The page's reach mode stays empty until a rig is supplied here.
export type Reach = {
  frames: number;
  draw: (ctx: CanvasRenderingContext2D, f: number, x: number, floor: number, zoom: number) => void;
};

export async function loadReach(_id: string): Promise<Reach | undefined> {
  return undefined;
}
