/** Original WJ geometry, designed as a neutral monochrome mark. */
export function BankBrand() {
  return (
    <span className="brand" role="img" aria-label="WJ Bank">
      <svg className="brand-mark" viewBox="0 0 55 32" fill="currentColor" aria-hidden="true">
        <path d="M1 3H7.5L13.2 21.1 19.8 3H24.7L31.3 21.1 37 3H43.5L34.5 29H28.6L22.25 11.6 15.9 29H10Z"/>
        <path d="M47 3H53.5V18.5C53.5 25.1 49.1 29 42.7 29H37.9L40 23.1H42.4C45.5 23.1 47 21.4 47 18.1Z"/>
      </svg>
      <span className="brand-name">BANK</span>
    </span>
  );
}
