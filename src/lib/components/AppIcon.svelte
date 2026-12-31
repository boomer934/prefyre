<script lang="ts" module>
  export type IconName =
    | 'pulse'
    | 'lib'
    | 'term'
    | 'gauge'
    | 'chat'
    | 'gear'
    | 'search'
    | 'side'
    | 'insp'
    | 'stop'
    | 'play'
    | 'updown'
    | 'right'
    | 'copy'
    | 'star'
    | 'starf'
    | 'more'
    | 'plus'
    | 'x'
    | 'check'
    | 'warn'
    | 'folder'
    | 'win'
    | 'globe'
    | 'up'
    | 'down'
    | 'scan'
    | 'sort'
    | 'sun'
    | 'trash';
</script>

<script lang="ts">
  interface Props {
    name: IconName;
    size?: 'md' | 'sm';
    class?: string;
  }

  let { name, size = 'md', class: className = '' }: Props = $props();
</script>

<svg
  class={['i', size === 'sm' && 's', className]}
  viewBox="0 0 24 24"
  aria-hidden="true"
>
  {#if name === 'pulse'}
    <path d="M3 12h4l2.5-7 5 14L17 12h4" />
  {:else if name === 'lib'}
    <path d="M5 4v16M9.5 4v16" />
    <rect x="14" y="4.4" width="4.4" height="15.8" rx="1" transform="rotate(-9 16 12)" />
  {:else if name === 'term'}
    <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
    <path d="M7 9.5l3 2.5-3 2.5M12.5 15H16" />
  {:else if name === 'gauge'}
    <path d="M4.6 17.5a9 9 0 1 1 14.8 0" />
    <path d="M12 13.5l4-5" />
    <circle class="f" cx="12" cy="13.5" r="1.6" />
  {:else if name === 'chat'}
    <path
      d="M12 4.5c-5 0-9 3.2-9 7.3 0 2.3 1.3 4.4 3.3 5.7L5.5 21l4.2-2.2c.7.2 1.5.2 2.3.2 5 0 9-3.2 9-7.2s-4-7.3-9-7.3z"
    />
  {:else if name === 'gear'}
    <path d="M4 7h9M18.5 7H20M4 17h1.5M11 17h9" />
    <circle cx="15.8" cy="7" r="2.6" />
    <circle cx="8.2" cy="17" r="2.6" />
  {:else if name === 'search'}
    <circle cx="11" cy="11" r="6.5" />
    <path d="M20 20l-4.2-4.2" />
  {:else if name === 'side'}
    <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
    <path d="M9.5 4.5v15" />
  {:else if name === 'insp'}
    <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
    <path d="M14.5 4.5v15" />
  {:else if name === 'stop'}
    <rect class="f" x="7" y="7" width="10" height="10" rx="2.2" />
  {:else if name === 'play'}
    <path
      class="f"
      d="M8 5.8c0-.9 1-1.5 1.8-1l9 6.2c.7.5.7 1.5 0 2l-9 6.2c-.8.5-1.8-.1-1.8-1z"
    />
  {:else if name === 'updown'}
    <path d="M8.5 9.5L12 6l3.5 3.5M8.5 14.5L12 18l3.5-3.5" />
  {:else if name === 'right'}
    <path d="M9.5 6l6 6-6 6" />
  {:else if name === 'copy'}
    <rect x="8.5" y="8.5" width="11.5" height="11.5" rx="3" />
    <path d="M15.5 5.5a2 2 0 0 0-2-1.5H6.5A2.5 2.5 0 0 0 4 6.5v7a2 2 0 0 0 1.5 2" />
  {:else if name === 'star'}
    <path
      d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"
    />
  {:else if name === 'starf'}
    <path
      class="f"
      d="M12 3.2l2.7 5.5 6.1.9-4.4 4.3 1 6L12 17l-5.4 2.9 1-6-4.4-4.3 6.1-.9z"
    />
  {:else if name === 'more'}
    <circle class="f" cx="5.5" cy="12" r="1.7" />
    <circle class="f" cx="12" cy="12" r="1.7" />
    <circle class="f" cx="18.5" cy="12" r="1.7" />
  {:else if name === 'plus'}
    <path d="M12 5.5v13M5.5 12h13" />
  {:else if name === 'x'}
    <path d="M7 7l10 10M17 7L7 17" />
  {:else if name === 'check'}
    <path d="M5.5 12.5l4.3 4.3 8.7-9.6" />
  {:else if name === 'warn'}
    <path
      d="M10.3 4.9L3.3 17a2 2 0 0 0 1.7 3h14a2 2 0 0 0 1.7-3l-7-12.1a2 2 0 0 0-3.4 0zM12 9.5v4"
    />
    <circle class="f" cx="12" cy="16.7" r="1.1" />
  {:else if name === 'folder'}
    <path
      d="M3.5 8V6.8A2.3 2.3 0 0 1 5.8 4.5h3.1l2.3 2.5h7a2.3 2.3 0 0 1 2.3 2.3v7.4a2.3 2.3 0 0 1-2.3 2.3H5.8a2.3 2.3 0 0 1-2.3-2.3z"
    />
  {:else if name === 'win'}
    <rect x="3" y="4.5" width="18" height="15" rx="3.5" />
    <path d="M3 9h18" />
  {:else if name === 'globe'}
    <circle cx="12" cy="12" r="8.5" />
    <path
      d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"
    />
  {:else if name === 'up'}
    <path d="M12 19V5.5M6 11.2l6-6 6 6" />
  {:else if name === 'down'}
    <path d="M12 5v13.5M6 12.8l6 6 6-6" />
  {:else if name === 'scan'}
    <path
      d="M19.5 11a7.6 7.6 0 0 0-13.7-3.5L4 9.5M4 4.5v5h5M4.5 13a7.6 7.6 0 0 0 13.7 3.5l1.8-2M20 19.5v-5h-5"
    />
  {:else if name === 'sort'}
    <path d="M4 7h16M7 12h10M10 17h4" />
  {:else if name === 'sun'}
    <circle cx="12" cy="12" r="4" />
    <path
      d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1.1 1.1M17.3 17.3l1.1 1.1M5.6 18.4l1.1-1.1M17.3 6.7l1.1-1.1"
    />
  {:else if name === 'trash'}
    <path d="M5 7h14M10 7V5h4v2M7 7l.8 12h8.4L17 7" />
  {/if}
</svg>
