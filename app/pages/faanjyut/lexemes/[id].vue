<script setup lang="ts">
definePageMeta({ layout: 'default', middleware: ['auth'] })
const route = useRoute()
</script>

<template>
  <FaanjyutLexemeDetail :id="String(route.params.id)" />
</template>
