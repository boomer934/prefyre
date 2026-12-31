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
  stroke-linecap="round"
  class="brand-mark-svg"
>
  <path d="M4 9c6 0 7 5 11 7M4 16h11M4 23c6 0 7-5 11-7" stroke="var(--ink-2)" stroke-width="2" />
  <path d="M15.5 6v20" stroke="var(--ink)" stroke-width="2.4" />
  <path d="M20 16h8M20 11h5.5M20 21h4.5" stroke="var(--ink)" stroke-width="2.4" />
</svg>

<style>
  .brand-mark-svg {
    display: block;
    flex-shrink: 0;
  }
</style>
