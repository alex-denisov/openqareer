/** B817 stage 2: tiny shared controls of the company card. */
export function Btn(props: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      className={`admin-btn${props.primary ? '' : ' is-secondary'}`}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.label}
    </button>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="admin-companies-flag">
      {text}
    </p>
  ) : null;
}
