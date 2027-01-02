import java.util.*;
import java.util.function.Function;
import java.util.stream.*;

/** Stream。 */
public class Streams {
    record Person(String name, int age, String city) {}

    static void show(Object value) { System.out.println(value); }

    public static void main(String[] args) {
        List<Person> people = List.of(new Person("佐藤", 30, "東京"), new Person("鈴木", 25, "大阪"), new Person("高橋", 41, "東京"), new Person("田中", 25, "福岡"));
        show(people.stream().filter(p -> p.age() > 25).map(Person::name).toList());
        show(people.stream().collect(Collectors.groupingBy(Person::city, TreeMap::new, Collectors.counting())));
        show(people.stream().sorted(Comparator.comparingInt(Person::age).thenComparing(Person::name)).map(Person::name).collect(Collectors.joining("、", "［", "］")));
        show(people.stream().mapToInt(Person::age).summaryStatistics().getAverage());
        show(people.stream().collect(Collectors.partitioningBy(p -> p.city().equals("東京"), Collectors.averagingInt(Person::age))));
        show(people.stream().collect(Collectors.toMap(Person::name, Function.identity(), (a, b) -> a, LinkedHashMap::new)).keySet());
        show(IntStream.rangeClosed(1, 10).filter(x -> x % 3 == 0).boxed().collect(Collectors.toList()));
        show(Stream.iterate(1L, x -> x * 2).limit(40).reduce(0L, Long::sum));
        show(Stream.of("a,b", "c").flatMap(s -> Arrays.stream(s.split(","))).collect(Collectors.toCollection(ArrayDeque::new)));
        show(DoubleStream.of(1.5, 2.5).map(Math::ceil).sum() + " " + LongStream.range(0, 5).max().getAsLong());
        show(Stream.of(5, 3, 5, 1).distinct().sorted(Comparator.reverseOrder()).toList() + " " + Stream.of(1, 2, 3).anyMatch(x -> x == 2)
            + " " + Stream.of("x").findFirst() + " " + Stream.empty().findAny().isPresent());
        show(IntStream.iterate(1, x -> x < 100, x -> x * 3).mapToObj(Integer::toString).collect(Collectors.joining("+")));
        show(Stream.of(1, 2, 3, 4, 5).takeWhile(x -> x < 4).dropWhile(x -> x < 2).peek(x -> System.out.print("<" + x + ">")).mapMulti((x, sink) -> { sink.accept(x); sink.accept(-x); }).toList());
        show(Stream.of(1, 2, 3, 4, 5).gather(Gatherers.windowFixed(2)).toList());
        show(Stream.of(4, 8).collect(Collectors.teeing(Collectors.summingInt(x -> x), Collectors.counting(), (a, b) -> a + "/" + b)));
        try {
            people.stream().map(p -> 1 / (p.age() - 25)).toList();
        } catch (ArithmeticException e) {
            for (StackTraceElement each : e.getStackTrace()) {
                System.out.println(each);
                if (each.getMethodName().equals("main")) break;
            }
        }
    }
}
