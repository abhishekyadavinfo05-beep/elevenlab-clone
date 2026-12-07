import React from "react";

interface VoiceOrbProps {
  colors: [string, string, string];
  size?: "xs" | "sm" | "md" | "lg";
  isPlaying?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: "w-5 h-5",
  sm: "w-7 h-7",
  md: "w-9 h-9",
  lg: "w-11 h-11",
};

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  colors,
  size = "md",
  isPlaying = false,
  className = "",
}) => {
  const [c1, c2, c3] = colors;
  return (
    <div
      className={`relative rounded-full shrink-0 overflow-hidden select-none ${SIZE_MAP[size]} ${className}`}
      style={{
        background: `radial-gradient(circle at 28% 24%, ${c2} 0%, ${c1} 52%, ${c3} 100%)`,
      }}
      aria-hidden="true"
    >
      <div
        className="absolute inset-0 opacity-35"
        style={{
          background:
            "radial-gradient(circle at 75% 78%, rgba(255,255,255,0.45) 0%, transparent 55%)",
        }}
      />
      {isPlaying && (
        <div className="absolute inset-0 bg-black/25 flex items-center justify-center gap-[2px]">
          <span className="w-[2px] h-2.5 bg-white rounded-full animate-bounce [animation-duration:550ms]" />
          <span className="w-[2px] h-3.5 bg-white rounded-full animate-bounce [animation-delay:120ms] [animation-duration:550ms]" />
          <span className="w-[2px] h-2 bg-white rounded-full animate-bounce [animation-delay:240ms] [animation-duration:550ms]" />
        </div>
      )}
    </div>
  );
};
