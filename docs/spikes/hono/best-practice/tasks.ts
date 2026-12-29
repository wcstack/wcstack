export type Task = { id: number; text: string; done: boolean };

/** Where the tasks are kept: memory here, a database in an app. */
export function createTasks() {
  const tasks: Task[] = [
    { id: 1, text: "Read the guide", done: true },
    { id: 2, text: "</script><b>{{ not markup }}</b>", done: false },
  ];
  return {
    list: async () => tasks,
    add: async (text: string) => { tasks.push({ id: tasks.length + 1, text, done: false }); },
    find: async (id: number) => tasks.find((task) => task.id === id),
  };
}
