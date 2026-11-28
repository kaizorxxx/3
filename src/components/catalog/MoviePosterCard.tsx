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
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-[#1D2026] mui-elevation-1 transition-transform duration-200 ease-out group-hover:-translate-y-1">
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
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#272B33] to-[#191C22]">
            <Film className="w-7 h-7 text-[#8E9099] mb-3" aria-hidden="true" />
            <span className="text-xs text-[#C4C6D0] line-clamp-3 leading-snug">
              {post.title}
            </span>
          </div>
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#A8C7FA]/0 group-hover:bg-[#A8C7FA]/[0.06] transition-colors duration-200"
        />
      </div>

      <div className="mt-2.5 px-0.5 space-y-0.5">
        <h3 className="text-sm font-medium text-[#E2E2E9] leading-snug line-clamp-2 group-hover:text-[#A8C7FA] transition-colors">
          {post.title}
        </h3>
        {subtitle && (
          <p className="text-xs text-[#8E9099] truncate">{subtitle}</p>
        )}
      </div>
    </button>
  );
}
