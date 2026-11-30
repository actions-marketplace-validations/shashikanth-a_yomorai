const STAR = 'M7 .9l1.8 3.9 4.2.5-3.1 2.9.8 4.2L7 10.3l-3.7 2.1.8-4.2L1 5.3l4.2-.5L7 .9Z';

function Stars() {
  return (
    <svg width="76" height="14" viewBox="0 0 76 14" aria-hidden="true" focusable="false">
      {[0, 1, 2, 3, 4].map((index) => (
        <path key={index} d={STAR} transform={`translate(${index * 15.5} 0)`} fill="currentColor" />
      ))}
    </svg>
  );
}

export interface RatingProps {
  rating: number;
  reviews: number;
  /** Show "(n reviews)" in full rather than the bare count. */
  long?: boolean;
}

/** Star rating with its score and review count. */
export function Rating({ rating, reviews, long = false }: RatingProps) {
  return (
    <p className="rating">
      <span className="rating__stars" role="img" aria-label={`Rated ${rating.toFixed(1)} out of 5`}>
        <span className="rating__empty">
          <Stars />
        </span>
        <span className="rating__fill" style={{ width: `${(rating / 5) * 100}%` }}>
          <Stars />
        </span>
      </span>
      <span>
        {rating.toFixed(1)} {long ? `· ${reviews} reviews` : `(${reviews})`}
      </span>
    </p>
  );
}
