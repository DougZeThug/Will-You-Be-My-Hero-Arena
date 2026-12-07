// Reach test for the cut profile (step E). Present only when the derived pieces exist.
export type Reach = {
  frames: number;
  draw: (ctx: CanvasRenderingContext2D, f: number, x: number, floor: number, zoom: number) => void;
};

export async function loadReach(_id: string): Promise<Reach | undefined> {
  return undefined;
}
