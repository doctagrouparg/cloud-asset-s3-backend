// The delivery gate. It will hand over the files of every project, in front of their private
// bucket. For now it has none to hand over.
export default {
  fetch: () => new Response("Not Found", { status: 404 }),
} satisfies ExportedHandler<Env>;
