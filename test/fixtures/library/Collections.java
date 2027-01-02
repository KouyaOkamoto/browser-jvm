import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.ConcurrentModificationException;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.ListIterator;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.function.BiFunction;
import java.util.function.Function;

/** HashMapとArrayList。 */
public class Collections {
    static void print(boolean value) { TestOutput.print(value ? 1 : 0); }
    static void print(Object value) { TestOutput.print(String.valueOf(value)); }

    /** ハッシュ値がすべて同じになるキー。HashMapの中が木になる */
    static final class Colliding implements Comparable<Colliding> {
        final int id;
        Colliding(int id) { this.id = id; }
        public int hashCode() { return 42; }
        public boolean equals(Object other) { return other instanceof Colliding c && c.id == id; }
        public int compareTo(Colliding other) { return Integer.compare(id, other.id); }
        public String toString() { return "C" + id; }
    }

    static final class Sum implements BiFunction<Integer, Integer, Integer> {
        public Integer apply(Integer a, Integer b) { return a + b > 50 ? null : a + b; }
    }

    static final class Length implements Function<String, Integer> {
        public Integer apply(String s) { return s.length(); }
    }

    static final class Backwards implements Comparator<String> {
        public int compare(String a, String b) { return b.compareTo(a); }
    }

    public static void main(String[] args) {
        maps();
        collisions();
        lists();
        sorting();
        failures();
    }

    static void maps() {
        Map<String, Integer> map = new HashMap<>();
        for (int i = 0; i < 100; i++) map.put("key" + i * 7919 % 100, i);
        map.put(null, -1);
        map.put("日本語", 1);
        print(map);
        print(map.size());
        print(map.get("key42") + " " + map.get(null) + " " + map.get("none") + " " + map.getOrDefault("none", 5));
        for (int i = 0; i < 100; i += 3) print(map.remove("key" + i));
        print(map.keySet());
        print(map.values());
        print(map.containsKey("key1") + " " + map.containsValue(1) + " " + map.hashCode());
        Sum sum = new Sum();
        for (int i = 0; i < 30; i++) map.merge("m" + i % 4, i, sum);
        print(map.computeIfAbsent("computed", new Length()));
        print(map.putIfAbsent("computed", 100));
        print(map);
        print(map.equals(new HashMap<>(map)));
        for (Iterator<Map.Entry<String, Integer>> i = map.entrySet().iterator(); i.hasNext(); ) {
            Map.Entry<String, Integer> entry = i.next();
            if (entry.getValue() % 2 == 0) i.remove();
            else entry.setValue(entry.getValue() * 2);
        }
        print(map);
        print(new LinkedHashMap<>(Map.of("only", 1)));
        print(new HashSet<>(List.of(5, 3, 1, 100, 17)));
    }

    static void collisions() {
        Map<Colliding, Integer> map = new HashMap<>();
        for (int i = 0; i < 200; i++) map.put(new Colliding(i * 37 % 200), i);
        long sum = 0;
        for (int i = 0; i < 250; i++) sum = sum * 31 + map.getOrDefault(new Colliding(i), -i);
        TestOutput.print(sum);
        for (int i = 0; i < 195; i++) map.remove(new Colliding(i));
        print(map);
    }

    static void lists() {
        List<Object> list = new ArrayList<>();
        for (int i = 0; i < 20; i++) list.add(i % 3 == 0 ? "文字" + i : (Object) i);
        list.add(2, null);
        list.remove(5);
        list.remove((Object) 7);
        list.addAll(4, Arrays.asList("x", 'y', 3.5, 4L, true));
        print(list);
        print(list.indexOf(null) + " " + list.contains(3.5) + " " + list.lastIndexOf(19) + " " + list.size());
        List<Object> part = list.subList(3, 8);
        part.set(0, "changed");
        part.remove(1);
        print(part + " " + list);
        list.removeAll(Arrays.asList(1, 2, null, "x"));
        print(list);
        ListIterator<Object> iterator = list.listIterator(3);
        while (iterator.hasPrevious()) if (iterator.previous() instanceof Integer n) iterator.set(-n);
        print(list);
        print(Arrays.toString(list.toArray()) + " " + list.toArray(new Object[0]).length);
        print(list.hashCode() == new ArrayList<>(list).hashCode());
        list.clear();
        print(list.isEmpty());
    }

    static void sorting() {
        List<String> names = new ArrayList<>();
        for (int i = 0; i < 100; i++) names.add(Integer.toString(i * 7919 % 1000, 36));
        names.sort(null);
        print(names);
        names.sort(new Backwards());
        print(names);
        // Arrays.sort(int[])は中でラムダを使うので、フェーズ3で確かめる
        int[] numbers = new int[500];
        for (int i = 0; i < numbers.length; i++) numbers[i] = i * 3 - 500;
        print(Arrays.toString(numbers));
        print(Arrays.binarySearch(numbers, 7) >= 0);
        print(Arrays.hashCode(numbers) + " " + Arrays.equals(numbers, numbers.clone()));
    }

    static void failures() {
        List<Integer> list = new ArrayList<>(List.of(1, 2, 3));
        try {
            for (Integer n : list) list.add(n);
        } catch (ConcurrentModificationException e) {
            print(e);
        }
        try {
            list.get(10);
        } catch (IndexOutOfBoundsException e) {
            print(e);
        }
        try {
            List.of(1).add(2);
        } catch (UnsupportedOperationException e) {
            print(e);
        }
        try {
            new HashMap<>().keySet().iterator().next();
        } catch (NoSuchElementException e) {
            print(e);
        }
        try {
            List.of(1, null);
        } catch (NullPointerException e) {
            print(e);
        }
    }
}
