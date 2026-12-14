import { patternCreateSchema } from "@leetlab/contracts";

const entries = [
  {
    slug: "two-pointers",
    title: "Two Pointers",
    category: "arrays",
    difficulty: "EASY",
    definition: "Track two positions and move the one that can eliminate candidates.",
    complexity: "O(n) time and O(1) extra space when the array is already sorted.",
    cue: "The input is sorted and you need two values whose sum matches a target.",
    example:
      "When the endpoint sum is too small, the left endpoint cannot pair with any remaining value.",
    anti: "The input is unsorted and preserving original positions rules out sorting in place.",
    pitfall: "Stop at left < right so you never use one entry twice.",
    code: `def has_pair(values, target):
    left, right = 0, len(values) - 1
    while left < right:
        total = values[left] + values[right]
        if total == target:
            return True
        if total < target:
            left += 1
        else:
            right -= 1
    return False`,
  },
  {
    slug: "sliding-window",
    title: "Sliding Window",
    category: "arrays",
    difficulty: "EASY",
    definition: "Maintain a contiguous segment and update its state as its edges move.",
    complexity: "O(n) time and O(1) extra space for a fixed-width sum.",
    cue: "Every candidate is a contiguous segment of the same width.",
    example: "For a length-three sum, subtract the outgoing value and add the incoming one.",
    anti: "Candidates can skip arbitrary positions.",
    pitfall: "Initialize the answer from the first window, since all sums can be negative.",
    code: `def max_window_sum(values, width):
    if not 1 <= width <= len(values):
        raise ValueError("invalid window width")
    current = best = sum(values[index] for index in range(width))
    for right in range(width, len(values)):
        current += values[right] - values[right - width]
        best = max(best, current)
    return best`,
  },
  {
    slug: "prefix-sums",
    title: "Prefix Sums",
    category: "arrays",
    difficulty: "EASY",
    definition: "Store cumulative sums so an interval sum is the difference of two prefixes.",
    complexity: "O(n) setup and space, O(1) per interval query.",
    cue: "Many range-sum queries reuse the same array without changing it.",
    example: "For indices [left, right), subtract prefix[left] from prefix[right].",
    anti: "Frequent point updates would force rebuilding many prefixes.",
    pitfall: "Include an initial zero so intervals starting at index zero need no special case.",
    code: `def prefix_sums(values):
    prefix = [0]
    for value in values:
        prefix.append(prefix[-1] + value)
    return prefix

def range_sum(prefix, left, right):
    return prefix[right] - prefix[left]`,
  },
  {
    slug: "binary-search",
    title: "Binary Search",
    category: "search",
    difficulty: "EASY",
    definition: "Use a monotonic condition to eliminate half of the remaining candidates.",
    complexity: "O(log n) time and O(1) extra space for lower-bound search.",
    cue: "The values are sorted and you need the first value greater than or equal to a target.",
    example: "All indices before the answer fail the test and all indices after it pass.",
    anti: "The condition can switch from true back to false within the search range.",
    pitfall:
      "Use a half-open range consistently and allow the insertion point to equal the length.",
    code: `def lower_bound(values, target):
    left, right = 0, len(values)
    while left < right:
        mid = (left + right) // 2
        if values[mid] < target:
            left = mid + 1
        else:
            right = mid
    return left`,
  },
  {
    slug: "monotonic-stack",
    title: "Monotonic Stack",
    category: "stacks",
    difficulty: "MEDIUM",
    definition:
      "Keep unresolved positions on a stack and resolve them when a new value crosses their threshold.",
    complexity: "O(n) time and O(n) space because every index is pushed and popped at most once.",
    cue: "For each position, find the nearest later value that is strictly larger.",
    example:
      "When 7 arrives, it resolves pending smaller values until the stack top is at least 7.",
    anti: "The task requires the largest value across a sliding range with expiring indices.",
    pitfall: "Store indices and pop only strictly smaller values when ties must stay unresolved.",
    code: `def next_greater(values):
    result = [-1] * len(values)
    pending = []
    for index, value in enumerate(values):
        while pending and values[pending[-1]] < value:
            result[pending.pop()] = index
        pending.append(index)
    return result`,
  },
  {
    slug: "breadth-first-search",
    title: "Breadth-First Search",
    category: "graphs",
    difficulty: "MEDIUM",
    definition: "Visit an unweighted graph in order of distance from a start node.",
    complexity: "O(V + E) time and O(V) extra space with adjacency lists.",
    cue: "Each move costs one step and you need the minimum number of steps.",
    example: "All nodes reached in two moves finish before any node reached in three moves.",
    anti: "Edge weights vary and the target minimizes total weight.",
    pitfall: "Mark a node seen when enqueuing it so multiple parents cannot add it twice.",
    code: `from collections import deque

def distances(graph, start):
    distance = {start: 0}
    queue = deque([start])
    while queue:
        node = queue.popleft()
        for neighbor in graph.get(node, []):
            if neighbor not in distance:
                distance[neighbor] = distance[node] + 1
                queue.append(neighbor)
    return distance`,
  },
  {
    slug: "depth-first-search",
    title: "Depth-First Search",
    category: "graphs",
    difficulty: "MEDIUM",
    definition: "Explore a path until it ends, then return to explore other branches.",
    complexity: "O(V + E) time and O(V) extra space for this explicit-stack implementation.",
    cue: "You need to discover all nodes reachable from a start node, and distance order is irrelevant.",
    example: "Visit all cells connected to a starting cell to identify its component.",
    anti: "An unweighted shortest path needs the earliest distance layer.",
    pitfall: "Track visited nodes before expanding neighbors in a graph that can contain cycles.",
    code: `def reachable(graph, start):
    seen = {start}
    stack = [start]
    while stack:
        node = stack.pop()
        for neighbor in graph.get(node, []):
            if neighbor not in seen:
                seen.add(neighbor)
                stack.append(neighbor)
    return seen`,
  },
  {
    slug: "one-dimensional-dp",
    title: "One-Dimensional Dynamic Programming",
    category: "dynamic-programming",
    difficulty: "MEDIUM",
    definition: "Compute a result for each prefix using results from smaller prefixes.",
    complexity: "O(n) time and O(1) extra space for maximum non-adjacent sum.",
    cue: "Choosing the current element rules out its immediate predecessor, and the result for the remaining prefix can be reused.",
    example:
      "At index i, compare skipping it with taking its value plus the best result through i-2.",
    anti: "The prefix alone does not determine which choices are still available.",
    pitfall: "Update both previous states together so the transition reads the old values.",
    code: `def max_non_adjacent_sum(values):
    two_back = one_back = 0
    for value in values:
        two_back, one_back = one_back, max(one_back, two_back + value)
    return one_back`,
  },
];

export const patternSeeds = entries.map(
  ({
    slug,
    title,
    category,
    difficulty,
    definition,
    complexity,
    cue,
    example,
    anti,
    pitfall,
    code,
  }) =>
    patternCreateSchema.parse({
      slug,
      problemIds: [],
      content: {
        title,
        category,
        difficulty,
        definition,
        complexity,
        cues: [{ text: cue, example }],
        antiSignals: [anti],
        pitfalls: [pitfall],
        referenceCode: [{ language: "python", code }],
        lessons: [{ slug: "worked-cue", title: "Apply the recognition cue", markdown: example }],
      },
    }),
);
