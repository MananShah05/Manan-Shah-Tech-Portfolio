"use client";

import { motion, type Variants } from "framer-motion";

function SkillItem({ name, index }: { name: string; index: number }) {
  const itemVariants: Variants = {
    hidden: { opacity: 0, y: 25 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: 0.6,
        ease: [0.23, 1, 0.32, 1] as const, // ease-out-strong
        delay: index * 0.05, // 50ms stagger
      },
    },
  };

  return (
    <motion.div
      variants={itemVariants}
      className="group flex flex-col items-center justify-center p-6 border border-border bg-surface hover:border-accent transition-all duration-300 relative cursor-pointer min-h-[150px] select-none"
      style={{ transitionDuration: "200ms" }} // Hover enter (Rule 5)
    >
      <div className="w-16 h-16 flex items-center justify-center relative transition-transform duration-300 group-hover:scale-105">
        <SkillIcon name={name} />
      </div>
      <span className="font-mono text-[9px] uppercase tracking-widest text-ink-muted group-hover:text-accent font-bold mt-4 transition-colors duration-300">
        {name}
      </span>
    </motion.div>
  );
}

function SkillIcon({ name }: { name: string }) {
  if (name === "Cinema 4D") {
    // 3D wireframe cube representing C4D
    return (
      <svg className="w-10 h-10 text-ink-muted group-hover:text-accent transition-colors duration-300 animate-pulse" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5M2 7v10M12 12v10M22 7v10" />
      </svg>
    );
  }
  if (name === "After Effects") {
    // Waveform circles representing motion design and compositing
    return (
      <svg className="w-10 h-10 text-ink-muted group-hover:text-accent transition-colors duration-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" strokeDasharray="3 3" />
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      </svg>
    );
  }
  if (name === "Premiere Pro") {
    // Film reel strips representing Premiere video editing
    return (
      <svg className="w-10 h-10 text-ink-muted group-hover:text-accent transition-colors duration-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M9 3v18M15 3v18M3 9h6M3 15h6M15 9h6M15 15h6" />
      </svg>
    );
  }
  // Photoshop: Stacked layer squares
  return (
    <svg className="w-10 h-10 text-ink-muted group-hover:text-accent transition-colors duration-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M12 2L2 7l10 5 10-5-10-5z" />
      <path d="M2 17l10 5 10-5" />
      <path d="M2 12l10 5 10-5" />
    </svg>
  );
}

export default function LottieSkillGrid() {
  const tools = ["Cinema 4D", "After Effects", "Premiere Pro", "Photoshop"];

  const gridVariants = {
    hidden: {},
    visible: {},
  };

  return (
    <div className="w-full relative z-10 my-12">
      <p className="font-mono text-[9px] uppercase tracking-widest text-ink-muted mb-4 font-bold border-b border-border/20 pb-2">
        Creative Tools Integration<span className="max-md:hidden"> (Hover to Animate)</span>
      </p>
      
      <motion.div
        variants={gridVariants}
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, margin: "-100px" }}
        className="grid grid-cols-2 md:grid-cols-4 gap-px bg-border border border-border"
      >
        {tools.map((tool, i) => (
          <SkillItem key={tool} name={tool} index={i} />
        ))}
      </motion.div>
    </div>
  );
}
