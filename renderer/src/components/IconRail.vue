<script setup lang="ts">
import { computed } from 'vue'
import type { Role } from '@shared/domain'
import { roleColor, roleInitial } from '../lib/colors'

const props = defineProps<{
  roles: Role[]
  activeRoleId: string
  creatingRole: boolean
  newRoleName: string
}>()

const emit = defineEmits<{
  (event: 'select-role', roleId: string): void
  (event: 'toggle-create-role'): void
  (event: 'create-role', name: string): void
  (event: 'update:new-role-name', value: string): void
  (event: 'open-settings'): void
}>()

const activeRole = computed(
  () => props.roles.find((role) => role.id === props.activeRoleId) ?? props.roles[0] ?? null
)

const avatarStyle = computed(() =>
  activeRole.value
    ? { background: `linear-gradient(140deg, ${roleColor(activeRole.value)}, var(--r3))` }
    : undefined
)

const avatarLetter = computed(() => roleInitial(activeRole.value ?? { name: '?' }))

function onRoleInput(event: Event): void {
  emit('update:new-role-name', (event.target as HTMLInputElement).value)
}

function submitRole(event: Event): void {
  event.preventDefault()
  const name = props.newRoleName.trim()
  if (name) emit('create-role', name)
}
</script>

<template>
  <nav class="rail">
    <div class="avatar" :style="avatarStyle" :title="activeRole?.name ?? '还没有角色'">
      {{ avatarLetter }}
    </div>

    <div class="dots">
      <button
        v-for="role in roles"
        :key="role.id"
        type="button"
        class="dot"
        :class="{ on: role.id === activeRoleId }"
        :style="{ background: roleColor(role) }"
        :title="role.name"
        @click="emit('select-role', role.id)"
      />
      <button type="button" class="dot add" title="新建角色" @click="emit('toggle-create-role')">+</button>
    </div>

    <form v-if="creatingRole" class="new-role" @submit="submitRole">
      <input
        :value="newRoleName"
        placeholder="角色名"
        maxlength="40"
        autofocus
        @input="onRoleInput"
        @keydown.esc="emit('toggle-create-role')"
      />
    </form>

    <div class="spacer" />

    <button type="button" class="gear" title="设置" @click="emit('open-settings')">⚙</button>
  </nav>
</template>

<style scoped>
.rail {
  width: 56px;
  flex: 0 0 56px;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 0;
  gap: 12px;
  position: relative;
  background: var(--panel);
}

.avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  flex: 0 0 34px;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 600;
  color: #0e1013;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08) inset;
  cursor: pointer;
}

.dots {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  padding-top: 4px;
}

.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: none;
  padding: 0;
  cursor: pointer;
  position: relative;
}

.dot.on {
  box-shadow:
    0 0 0 1px var(--bg),
    0 0 0 2px rgba(216, 166, 87, 0.75);
}

.dot.add {
  background: transparent;
  color: var(--dim);
  font-size: 12px;
  line-height: 10px;
  border: 1px dashed var(--line-strong);
}

.dot.add:hover {
  color: var(--accent);
  border-color: rgba(216, 166, 87, 0.5);
}

.new-role {
  position: absolute;
  left: 52px;
  top: 56px;
  z-index: 30;
}

.new-role input {
  width: 132px;
  background: var(--panel-2);
  border: 1px solid var(--line-strong);
  border-radius: 4px;
  color: var(--text);
  font-size: 12px;
  padding: 5px 7px;
  outline: none;
}

.spacer {
  flex: 1;
}

.gear {
  width: 28px;
  height: 28px;
  border-radius: 4px;
  display: grid;
  place-items: center;
  color: var(--dim);
  font-size: 13px;
}

.gear:hover {
  background: var(--panel-2);
  color: var(--text);
}
</style>
