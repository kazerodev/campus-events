<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { listenToNotifications } from '../api/notifications.js';
import { toToast } from '../utils/toast.js';

const SHOW_MS = 6000;

const toasts = ref([]);
let nextId = 1;
let stopListening = () => {};

function close(id) {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}

function show(notification) {
  const toast = toToast(notification);
  if (!toast) return;
  const id = nextId++;
  toasts.value.push({ id, ...toast });
  setTimeout(() => close(id), SHOW_MS);
}

onMounted(() => {
  stopListening = listenToNotifications(show);
});

onUnmounted(() => stopListening());
</script>

<template>
  <!-- aria-live: a screen reader reads a new toast out loud without moving the focus. -->
  <div class="toasts" aria-live="polite">
    <div v-for="toast in toasts" :key="toast.id" class="toast">
      <p class="toast__text">{{ toast.text }}</p>
      <RouterLink :to="`/events/${toast.eventId}`" class="toast__link" @click="close(toast.id)">View</RouterLink>
      <button type="button" class="toast__close" aria-label="Close notification" @click="close(toast.id)">×</button>
    </div>
  </div>
</template>
