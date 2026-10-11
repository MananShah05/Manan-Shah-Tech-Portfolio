/** Shared by the animated (three.js) and static (2D canvas) hero network. */

export interface NetworkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  baseX: number;
  baseY: number;
  baseZ: number;
}

export const PARTICLE_COUNT = 70;
export const CONNECTION_DIST = 4.5;
export const CAMERA_FOV = 60;
export const CAMERA_Z = 18;
export const POINT_SIZE = 0.12;
export const POINT_OPACITY = 0.5;

export function networkColors(isDark: boolean) {
  return {
    point: isDark ? 0x62c295 : 0x8a8478,
    line: isDark ? 0x4ba37b : 0x1b4332,
    /** Resting line opacity (the animated version oscillates around it). */
    lineOpacity: isDark ? 0.18 : 0.06,
  };
}

export function createNetworkParticles(): NetworkParticle[] {
  const particles: NetworkParticle[] = [];
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const x = (Math.random() - 0.5) * 28;
    const y = (Math.random() - 0.5) * 20;
    const z = (Math.random() - 0.5) * 10;
    particles.push({
      x,
      y,
      z,
      vx: (Math.random() - 0.5) * 0.008,
      vy: (Math.random() - 0.5) * 0.008,
      vz: (Math.random() - 0.5) * 0.004,
      baseX: x,
      baseY: y,
      baseZ: z,
    });
  }
  return particles;
}
