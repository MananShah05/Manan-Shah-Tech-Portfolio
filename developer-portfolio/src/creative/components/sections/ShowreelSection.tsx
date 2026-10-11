"use client";

import { lazy, useRef, useState, useEffect, Suspense } from "react";
import { Volume2, VolumeX, Play, Pause } from "lucide-react";
import { usePerformance } from "@/contexts/PerformanceContext";

// RULE 2: Performance gates (non-negotiable)
// The audio-reactive R3F overlay (and three.js) loads only when it's shown;
// it carries its own error boundary for R3F crashes.
const ShowreelCanvas = lazy(() =>
  import("./ShowreelCanvas").then((m) => ({ default: m.ShowreelCanvas }))
);

export function ShowreelSection() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  // Decorative 3D overlay: skipped on low-power devices and low GPU tiers.
  const { reducedEffects, gpuTier } = usePerformance();
  const show3D = !reducedEffects && gpuTier !== "low" && gpuTier !== "pending";
  
  // Web Audio API refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const dataArrayRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      videoRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  const toggleMute = () => {
    if (!videoRef.current) return;
    
    // Initialize Web Audio API on first user interaction (browser requirement)
    if (!audioContextRef.current && videoRef.current) {
      try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioContextClass();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64; // Low FFT size for fast reactivity

        const source = ctx.createMediaElementSource(videoRef.current);
        source.connect(analyser);
        analyser.connect(ctx.destination);

        audioContextRef.current = ctx;
        analyserRef.current = analyser;
        sourceRef.current = source;
        dataArrayRef.current = new Uint8Array(analyser.frequencyBinCount);
      } catch (err) {
        console.warn("Failed to initialize Web Audio API:", err);
      }
    }

    // Toggle mute state
    const nextMuted = !isMuted;
    videoRef.current.muted = nextMuted;
    setIsMuted(nextMuted);

    // Resume AudioContext if unmuting
    if (!nextMuted && audioContextRef.current) {
      audioContextRef.current.resume().catch(() => {});
    }
  };

  // Clean up Web Audio nodes on unmount
  useEffect(() => {
    return () => {
      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => {});
      }
    };
  }, []);

  // Dynamic IntersectionObserver to pause/play video based on viewport visibility
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (isPlaying) {
            video.play().catch(() => {});
          }
        } else {
          video.pause();
        }
      },
      { threshold: 0.15 }
    );

    observer.observe(video);

    return () => {
      observer.unobserve(video);
    };
  }, [isPlaying]);

  return (
    <section id="showreel" className="w-full relative h-[70vh] min-h-[500px] border-y-2 border-border overflow-hidden bg-black flex items-center justify-center">
      {/* Background reel video */}
      <video
        ref={videoRef}
        src="https://assets.mixkit.co/videos/preview/mixkit-abstract-laser-lights-background-32212-large.mp4"
        autoPlay
        loop
        muted
        playsInline
        className="absolute inset-0 w-full h-full object-cover opacity-50 z-0 select-none pointer-events-none"
      />

      {/* R3F Canvas overlay (pointer-events-none so users can interact with UI elements underneath) */}
      {show3D && (
        <Suspense fallback={null}>
          <ShowreelCanvas
            analyserRef={analyserRef}
            dataArrayRef={dataArrayRef}
            isMuted={isMuted}
          />
        </Suspense>
      )}

      {/* Fullscreen typographic Overlay content */}
      <div className="absolute inset-0 z-20 flex flex-col justify-between p-8 md:p-12 pointer-events-none">
        {/* Top Header */}
        <div className="flex justify-between items-start w-full">
          <div>
            <span className="font-mono text-[9px] uppercase tracking-widest text-accent flex items-center gap-1.5 animate-pulse">
              <span className="w-1.5 h-1.5 bg-accent rounded-full" />
              studio.showreel()
            </span>
            <h2 className="font-display text-4xl md:text-5xl font-bold uppercase tracking-tighter text-white mt-1">
              Motion Graphic Reel
            </h2>
          </div>
          <div className="font-mono text-[9px] uppercase tracking-widest text-white/40">
            FRAME: 01 // 60
          </div>
        </div>

        {/* Bottom controls row (needs pointer-events-auto to click buttons) */}
        <div className="flex items-center justify-between w-full pointer-events-auto">
          {/* Controls */}
          <div className="flex items-center gap-4">
            <button
              onClick={togglePlay}
              className="w-12 h-12 rounded-full border-2 border-white/20 hover:border-accent hover:text-accent bg-black/40 text-white flex items-center justify-center transition-all duration-300 active:scale-[0.95] cursor-pointer"
            >
              {isPlaying ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
            </button>
            
            <button
              onClick={toggleMute}
              className={`flex items-center gap-2 px-5 py-3 rounded-full border-2 text-xs font-mono uppercase tracking-widest transition-all duration-300 active:scale-[0.95] cursor-pointer ${
                isMuted
                  ? "border-white/20 bg-black/40 text-white hover:border-white"
                  : "border-accent bg-accent/20 text-accent hover:bg-accent/30 animate-pulse"
              }`}
            >
              {isMuted ? (
                <>
                  <VolumeX size={14} />
                  <span>Unmute (Reacts to Audio)</span>
                </>
              ) : (
                <>
                  <Volume2 size={14} />
                  <span>Mute Audio</span>
                </>
              )}
            </button>
          </div>
          
          <div className="hidden md:block font-mono text-[8px] uppercase tracking-widest text-white/30 text-right">
            DRIVEN_BY_WEB_AUDIO_API<br />
            FREQUENCY_BINS: 32_CORES
          </div>
        </div>
      </div>
    </section>
  );
}
