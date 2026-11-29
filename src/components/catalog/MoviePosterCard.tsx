import React, { useState } from 'react';
import { Film } from 'lucide-react';
import type { Post } from '../../types/valora';

interface MoviePosterCardProps {
  post: Post;
  subtitle?: string;
  onSelect: (post: Post) => void;
}

export function MoviePosterCard({ post, subtitle, onSelect }: MoviePosterCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const showImage = Boolean(post.image) && !imageFailed;

  return (
    <button
      type="button"
      onClick={() => onSelect(post)}
      className="group text-left w-full focus:outline-none cursor-pointer"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl bg-[#11141A] border border-white/[0.07] group-hover:border-white/[0.16] transition-all duration-150 ease-out group-hover:-translate-y-0.5">
        {showImage ? (
          <img
            src={post.image}
            alt={post.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="w-full h-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#161A22] to-[#11141A]">
            <Film className="w-6 h-6 text-[#6E7788] mb-2.5" aria-hidden="true" />
            <span className="text-xs text-[#A6AEBE] line-clamp-3 leading-snug">
              {post.title}
            </span>
          </div>
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#A8C7FA]/0 group-hover:bg-[#A8C7FA]/[0.04] transition-colors duration-150"
        />
      </div>

      <div className="mt-2.5 px-0.5 space-y-0.5">
        <h3 className="text-[13px] font-medium text-[#ECEFF4] leading-snug line-clamp-2 group-hover:text-[#A8C7FA] transition-colors">
          {post.title}
        </h3>
        {subtitle && (
          <p className="text-xs text-[#6E7788] truncate">{subtitle}</p>
        )}
      </div>
    </button>
  );
}
