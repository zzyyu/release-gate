export const productName = "ReleaseGate";

export function Brand() {
  return (
    <a className="brand" href="/">
      <span className="mark" aria-hidden="true">
        <svg
          width="36"
          height="36"
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <rect width="32" height="32" rx="7" fill="#1d1d1f" />
          <circle cx="10" cy="11" r="3" stroke="#fff" strokeWidth="2" />
          <circle cx="22" cy="11" r="3" stroke="#fff" strokeWidth="2" />
          <circle cx="16" cy="22" r="3" stroke="#fff" strokeWidth="2" />
          <path
            d="M10 11L16 22M22 11L16 22M10 11L22 11"
            stroke="#fff"
            strokeWidth="1.5"
            strokeLinecap="round"
            opacity="0.5"
          />
          <circle cx="10" cy="11" r="1.5" fill="#fff" />
          <circle cx="22" cy="11" r="1.5" fill="#fff" />
          <circle cx="16" cy="22" r="1.5" fill="#fff" />
        </svg>
      </span>
      <span>
        {productName} <span className="brand-sub">发版评审工作台</span>
      </span>
    </a>
  );
}
