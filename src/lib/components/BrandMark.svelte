<script lang="ts">
  interface Props {
    size?: number;
  }
  let { size = 26 }: Props = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 32 32"
  fill="none"
  aria-hidden="true"
  class="brand-mark-svg"
>
  <rect
    x="1.5"
    y="1.5"
    width="29"
    height="29"
    rx="6"
    fill="var(--bg-surface)"
    stroke="var(--border-strong)"
    stroke-width="1.2"
  />
  <!-- Tre flussi prefill convergenti -->
  <path
    d="M5.5 9.5 C10 9.5, 11.5 13.5, 15 16"
    stroke="var(--accent-prefill)"
    stroke-width="1.9"
    stroke-linecap="round"
  />
  <path
    d="M5.5 16 L15 16"
    stroke="var(--accent-prefill)"
    stroke-width="1.9"
    stroke-linecap="round"
  />
  <path
    d="M5.5 22.5 C10 22.5, 11.5 18.5, 15 16"
    stroke="var(--accent-prefill)"
    stroke-width="1.9"
    stroke-linecap="round"
  />
  <!-- Fenditura verticale d'innesco -->
  <line
    x1="15.5"
    y1="7.5"
    x2="15.5"
    y2="24.5"
    stroke="var(--ink-primary)"
    stroke-width="2"
    stroke-linecap="round"
  />
  <!-- Impulso orizzontale di token in decode -->
  <line
    x1="18.2"
    y1="16"
    x2="26.5"
    y2="16"
    stroke="var(--accent-decode)"
    stroke-width="2.6"
    stroke-linecap="round"
  />
  <line
    x1="19.5"
    y1="11.5"
    x2="25"
    y2="11.5"
    stroke="var(--accent-decode)"
    stroke-width="1.5"
    stroke-linecap="round"
    opacity="0.72"
  />
  <line
    x1="19.5"
    y1="20.5"
    x2="24.2"
    y2="20.5"
    stroke="var(--accent-decode)"
    stroke-width="1.5"
    stroke-linecap="round"
    opacity="0.72"
  />
</svg>

<style>
  .brand-mark-svg {
    display: block;
    flex-shrink: 0;
  }
</style>
