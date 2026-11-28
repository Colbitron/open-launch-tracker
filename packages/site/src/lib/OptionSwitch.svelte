<!--
  A switch between two or three options, side by side, the chosen one
  filled and ticked: the units, and what the settings switch on and off.
  It is a group of radio buttons, so Tab reaches the chosen option and the
  arrow keys choose another. Out of use (`disabled`), it is dimmed and
  skipped by Tab, as a disabled control is. The group is named by `label`, which is read
  and not seen, or by an element on the page that names it, `labelledBy`.
-->
<script lang="ts" generics="Value extends string">
  interface Props {
    /** The group's name, read and not seen. */
    label?: string | undefined;
    /** The id of an element whose text names the group, in place of `label`. */
    labelledBy?: string | undefined;
    /** The id of an element whose text describes the group, where there is one. */
    describedBy?: string | undefined;
    /** The options, in the order shown, each with the words on it. */
    options: readonly { value: Value; label: string }[];
    /** The chosen option. */
    value: Value;
    /** Told when the viewer chooses another. */
    onChoose: (value: Value) => void;
    /** Out of use: shown, its choice kept, and not to be changed. */
    disabled?: boolean;
  }

  const {
    label,
    labelledBy,
    describedBy,
    options,
    value,
    onChoose,
    disabled = false,
  }: Props = $props();
  const id = $props.id();
</script>

<fieldset
  aria-labelledby={labelledBy}
  aria-describedby={describedBy}
  {disabled}
>
  {#if label !== undefined}
    <legend class="visually-hidden">{label}</legend>
  {/if}
  {#each options as option (option.value)}
    <label>
      <input
        type="radio"
        name={id}
        value={option.value}
        checked={value === option.value}
        onchange={() => {
          onChoose(option.value);
        }}
      />
      <span>{option.label}</span>
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    display: flex;
    margin: 0;
    padding: 0;
    border: 0;
  }

  label {
    position: relative;
    cursor: pointer;
  }

  /* The radio button itself is not drawn; it lies over its option, whole,
     so that it takes the pointer and is scrolled into view with it. */
  input {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  span {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: 2rem;
    padding: 0 var(--space-s);
    border: 1px solid var(--color-control-edge);
    background-color: var(--color-control);
    font-size: var(--text-s);
  }

  label:first-of-type span {
    border-start-start-radius: var(--radius);
    border-end-start-radius: var(--radius);
  }

  label:not(:first-of-type) span {
    border-inline-start: 0;
  }

  label:last-of-type span {
    border-start-end-radius: var(--radius);
    border-end-end-radius: var(--radius);
  }

  span:hover {
    background-color: var(--color-control-hover);
  }

  /* Out of use, as the size's slider is while 3D models are off: dimmed,
     and the pointer does not offer it. */
  fieldset:disabled label,
  fieldset:disabled input {
    cursor: default;
  }

  fieldset:disabled span {
    opacity: 0.5;
  }

  fieldset:disabled span:hover {
    background-color: var(--color-control);
  }

  input:checked + span {
    border-color: var(--color-link);
    background-color: var(--color-link);
    color: var(--color-on-accent);
    font-weight: 600;
  }

  /* Not by color alone: the chosen option is ticked. */
  input:checked + span::before {
    content: "";
    inline-size: 0.3rem;
    block-size: 0.6rem;
    margin-inline-end: 0.5rem;
    border: solid currentcolor;
    border-width: 0 0.125rem 0.125rem 0;
    rotate: 45deg;
    translate: 0 -0.1rem;
  }

  input:focus-visible + span {
    position: relative;
    outline: 0.125rem solid var(--color-focus);
    outline-offset: 0.125rem;
  }

  /* Last, so that it holds over the chosen option's colors too. */
  @media (forced-colors: active) {
    fieldset:disabled span,
    fieldset:disabled input:checked + span {
      border-color: GrayText;
      color: GrayText;
    }
  }
</style>
